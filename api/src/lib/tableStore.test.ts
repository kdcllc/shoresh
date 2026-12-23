// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ConflictError, type TableName } from './ports';
import { checkConnectionString, createTableStore, decodeKey, encodeKey, type TableClientLike, type TablePage } from './tableStore';

function httpError(statusCode: number, code?: string): Error {
  return Object.assign(new Error(`status ${statusCode}`), { statusCode, ...(code ? { code } : {}) });
}

/** A fake table client over a Map that records its calls and can be told to fail. */
function fakeClient() {
  const rows = new Map<string, Record<string, unknown>>();
  let counter = 0;
  const state = { tableExists: false, failNext: undefined as Error | undefined, pages: undefined as TablePage[] | undefined };
  const key = (p: unknown, r: unknown) => `${String(p)}|${String(r)}`;
  const gate = () => {
    if (!state.tableExists) throw httpError(404, 'TableNotFound');
    if (state.failNext) {
      const error = state.failNext;
      state.failNext = undefined;
      throw error;
    }
  };
  const client = {
    createTable: vi.fn(async () => {
      state.tableExists = true;
    }),
    getEntity: vi.fn(async (p: string, r: string) => {
      gate();
      const found = rows.get(key(p, r));
      if (!found) throw httpError(404, 'ResourceNotFound');
      return { ...found };
    }),
    createEntity: vi.fn(async (e: Record<string, unknown>) => {
      gate();
      if (rows.has(key(e.partitionKey, e.rowKey))) throw httpError(409, 'EntityAlreadyExists');
      rows.set(key(e.partitionKey, e.rowKey), { ...e, etag: `e${++counter}` });
    }),
    updateEntity: vi.fn(async (e: Record<string, unknown>, _mode: string, options?: { etag?: string }) => {
      gate();
      const current = rows.get(key(e.partitionKey, e.rowKey));
      if (!current) throw httpError(404, 'ResourceNotFound');
      if (options?.etag !== undefined && options.etag !== current.etag) throw httpError(412, 'UpdateConditionNotSatisfied');
      rows.set(key(e.partitionKey, e.rowKey), { ...e, etag: `e${++counter}` });
    }),
    upsertEntity: vi.fn(async (e: Record<string, unknown>) => {
      gate();
      rows.set(key(e.partitionKey, e.rowKey), { ...e, etag: `e${++counter}` });
    }),
    deleteEntity: vi.fn(async (p: string, r: string, options?: { etag?: string }) => {
      gate();
      const current = rows.get(key(p, r));
      if (!current) throw httpError(404, 'ResourceNotFound');
      if (options?.etag !== undefined && options.etag !== current.etag) throw httpError(412, 'UpdateConditionNotSatisfied');
      rows.delete(key(p, r));
    }),
    submitTransaction: vi.fn(async () => {
      gate();
      return { status: 202 };
    }),
    listEntities: vi.fn((options?: { queryOptions?: { filter?: string; select?: string[] } }) => ({
      byPage: (settings?: { maxPageSize?: number; continuationToken?: string }) =>
        (async function* () {
          void options;
          void settings;
          gate();
          for (const page of state.pages ?? [Object.assign([...rows.values()], {}) as TablePage]) yield page;
        })(),
    })),
  };
  return { client, rows, state };
}

function build() {
  const fake = fakeClient();
  const tables: TableName[] = [];
  const store = createTableStore('unused', {
    clientFor: (table) => {
      tables.push(table);
      return fake.client as unknown as TableClientLike;
    },
  });
  return { ...fake, store, tables };
}

describe('key encoding', () => {
  it('round-trips keys with the characters Azure forbids and removes them', () => {
    const awkward = 'a/b\\c#d?e%f g@h.i+j שלום\t';
    const encoded = encodeKey(awkward);
    expect(encoded).not.toMatch(/[/\\#?\t]/);
    expect(decodeKey(encoded)).toBe(awkward);
  });

  it('stores under encoded keys and returns the original ones', async () => {
    const { store, client } = build();
    await store.write('items', { kind: 'insert', entity: { partition: 'p/1#', row: 'r?2\\', name: 'x' } });
    expect(client.createEntity).toHaveBeenCalledWith({ partitionKey: 'p%2F1%23', rowKey: 'r%3F2%5C', name: 'x' });
    const found = await store.get('items', 'p/1#', 'r?2\\');
    expect(found).toMatchObject({ partition: 'p/1#', row: 'r?2\\', name: 'x' });
    expect(found?.etag).toBeDefined();
    expect(found).not.toHaveProperty('partitionKey');
  });
});

describe('integers', () => {
  it('sends integers outside the Int32 range as Int64 and leaves other numbers alone', async () => {
    const { store, client } = build();
    const big = Date.UTC(2026, 0, 1);
    await store.write('items', { kind: 'upsert', entity: { partition: 'p', row: 'r', expiresAt: big, small: 5, negative: -3_000_000_000, fraction: 1.5, edge: 2_147_483_647 } });
    const sent = client.upsertEntity.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(sent.expiresAt).toBe(BigInt(big));
    expect(sent.negative).toBe(BigInt(-3_000_000_000));
    expect(sent.small).toBe(5);
    expect(sent.fraction).toBe(1.5);
    expect(sent.edge).toBe(2_147_483_647);
  });

  it('reads Int64 values back as numbers', async () => {
    const { store, state, rows } = build();
    state.tableExists = true;
    rows.set('p|r', { partitionKey: 'p', rowKey: 'r', etag: 'e', endsAt: BigInt(Date.UTC(2026, 0, 1)) });
    expect((await store.get('items', 'p', 'r'))?.endsAt).toBe(Date.UTC(2026, 0, 1));
  });
});

describe('missing tables', () => {
  it('creates the table once and retries the call', async () => {
    const { store, client, tables } = build();
    await store.write('codes', { kind: 'insert', entity: { partition: 'p', row: 'r', a: 1 } });
    expect(client.createTable).toHaveBeenCalledTimes(1);
    expect(client.createEntity).toHaveBeenCalledTimes(2);
    await store.write('codes', { kind: 'upsert', entity: { partition: 'p', row: 'r2', a: 1 } });
    expect(client.createTable).toHaveBeenCalledTimes(1);
    expect(new Set(tables)).toEqual(new Set(['codes']));
  });

  it('tolerates the table being created by someone else meanwhile (409)', async () => {
    const { store, client } = build();
    client.createTable.mockImplementationOnce(async () => {
      throw httpError(409, 'TableAlreadyExists');
    });
    // table appears after the failed create
    client.getEntity.mockImplementationOnce(async () => {
      throw httpError(404, 'TableNotFound');
    });
    expect(await store.get('items', 'p', 'r')).toBeUndefined();
  });

  it('gives an empty read and an empty query for a missing table', async () => {
    const { store } = build();
    expect(await store.get('items', 'p', 'r')).toBeUndefined();
    expect(await store.query('limits', 'p')).toEqual({ entities: [] });
  });

  it('does not retry forever when the table stays missing', async () => {
    const { store, client } = build();
    client.createTable.mockImplementation(async () => {});
    await expect(store.write('items', { kind: 'insert', entity: { partition: 'p', row: 'r' } })).rejects.toMatchObject({ statusCode: 404 });
    expect(client.createTable).toHaveBeenCalledTimes(1);
    expect(client.createEntity).toHaveBeenCalledTimes(2);
  });
});

describe('conflicts', () => {
  it('insert of an existing row, and a stale etag, are ConflictError', async () => {
    const { store } = build();
    await store.write('items', { kind: 'insert', entity: { partition: 'p', row: 'r', n: 1 } });
    await expect(store.write('items', { kind: 'insert', entity: { partition: 'p', row: 'r' } })).rejects.toBeInstanceOf(ConflictError);
    await expect(store.write('items', { kind: 'replace', entity: { partition: 'p', row: 'r', etag: 'stale' } })).rejects.toBeInstanceOf(ConflictError);
    await expect(store.write('items', { kind: 'delete', entity: { partition: 'p', row: 'r', etag: 'stale' } })).rejects.toBeInstanceOf(ConflictError);
  });

  it('replace passes the etag and Replace mode and succeeds with the current etag', async () => {
    const { store, client } = build();
    await store.write('items', { kind: 'insert', entity: { partition: 'p', row: 'r', n: 1 } });
    const current = await store.get('items', 'p', 'r');
    await store.write('items', { kind: 'replace', entity: { partition: 'p', row: 'r', n: 2, etag: current?.etag } });
    expect(client.updateEntity).toHaveBeenLastCalledWith(expect.objectContaining({ n: 2 }), 'Replace', { etag: current?.etag });
    expect(client.updateEntity.mock.calls[0]?.[0]).not.toHaveProperty('etag');
  });

  it('replace of a missing row is a ConflictError, like MemoryStore', async () => {
    const { store } = build();
    await store.write('items', { kind: 'insert', entity: { partition: 'p', row: 'other' } });
    await expect(store.write('items', { kind: 'replace', entity: { partition: 'p', row: 'gone' } })).rejects.toBeInstanceOf(ConflictError);
  });

  it('upsert uses Replace', async () => {
    const { store, client } = build();
    await store.write('items', { kind: 'upsert', entity: { partition: 'p', row: 'r', n: 1 } });
    expect(client.upsertEntity).toHaveBeenCalledWith(expect.anything(), 'Replace');
  });

  it('delete of a missing row is a no-op without an etag and a conflict with one', async () => {
    const { store } = build();
    await store.write('items', { kind: 'insert', entity: { partition: 'p', row: 'other' } });
    await expect(store.write('items', { kind: 'delete', entity: { partition: 'p', row: 'gone' } })).resolves.toBeUndefined();
    await expect(store.write('items', { kind: 'delete', entity: { partition: 'p', row: 'gone', etag: 'x' } })).rejects.toBeInstanceOf(ConflictError);
  });

  it('other errors pass through unchanged', async () => {
    const { store, state } = build();
    await store.write('items', { kind: 'insert', entity: { partition: 'p', row: 'r' } });
    state.failNext = httpError(500);
    await expect(store.get('items', 'p', 'r')).rejects.toMatchObject({ statusCode: 500 });
  });
});

describe('transact', () => {
  it('sends one batch with Replace mode and no etag for deletes', async () => {
    const { store, client } = build();
    await store.transact('items', [
      { kind: 'insert', entity: { partition: 'p', row: 'a', v: 1 } },
      { kind: 'replace', entity: { partition: 'p', row: 'b', etag: 'e1' } },
      { kind: 'upsert', entity: { partition: 'p', row: 'c' } },
      { kind: 'delete', entity: { partition: 'p', row: 'd' } },
    ]);
    const actions = (client.submitTransaction.mock.calls as unknown as unknown[][][]).at(-1)?.[0] as unknown[][];
    expect(actions.map((a) => a[0])).toEqual(['create', 'update', 'upsert', 'delete']);
    expect(actions[1]?.slice(2)).toEqual(['Replace', { etag: 'e1' }]);
    expect(actions[2]?.[2]).toBe('Replace');
  });

  it('refuses a batch delete that carries an etag, because the SDK would ignore it', async () => {
    const { store, client } = build();
    await expect(store.transact('items', [{ kind: 'delete', entity: { partition: 'p', row: 'a', etag: 'e1' } }])).rejects.toThrow('etag');
    expect(client.submitTransaction).not.toHaveBeenCalled();
  });

  it.each([404, 409, 412])('maps a %i inside a batch to ConflictError', async (status) => {
    const { store, state } = build();
    state.tableExists = true;
    state.failNext = httpError(status, 'ResourceNotFound');
    await expect(store.transact('items', [{ kind: 'delete', entity: { partition: 'p', row: 'a' } }])).rejects.toBeInstanceOf(ConflictError);
  });

  it('maps a failed sub-response to ConflictError', async () => {
    const { store, client } = build();
    client.submitTransaction.mockResolvedValueOnce({ status: 202, subResponses: [{ status: 204 }, { status: 404 }] } as never);
    await expect(store.transact('items', [{ kind: 'upsert', entity: { partition: 'p', row: 'a' } }])).rejects.toBeInstanceOf(ConflictError);
  });

  it('creates a missing table, retries, and checks size and partition', async () => {
    const { store, client } = build();
    await store.transact('items', [{ kind: 'insert', entity: { partition: 'p', row: 'a' } }]);
    expect(client.createTable).toHaveBeenCalledTimes(1);
    await expect(store.transact('items', [{ kind: 'insert', entity: { partition: 'p', row: 'a' } }, { kind: 'insert', entity: { partition: 'q', row: 'b' } }])).rejects.toThrow('one partition');
    const many = Array.from({ length: 101 }, (_, i) => ({ kind: 'insert' as const, entity: { partition: 'p', row: String(i) } }));
    await expect(store.transact('items', many)).rejects.toThrow('at most 100');
    await expect(store.transact('items', [])).resolves.toBeUndefined();
  });
});

describe('query', () => {
  it('filters by the encoded partition and by seq, quoting safely', async () => {
    const { store, client, state } = build();
    state.tableExists = true;
    await store.query('items', "o'brien/x", { seqAbove: 5, limit: 50 });
    expect(client.listEntities).toHaveBeenCalledWith({ queryOptions: { filter: "PartitionKey eq 'o''brien%2Fx' and seq gt 5" } });
    await store.query('items', 'p', { seqAbove: 3_000_000_000 });
    expect(client.listEntities).toHaveBeenLastCalledWith({ queryOptions: { filter: "PartitionKey eq 'p' and seq gt 3000000000L" } });
  });

  it('decodes rows, drops service properties and passes the continuation token on, even for an empty page', async () => {
    const { store, state } = build();
    state.tableExists = true;
    state.pages = [Object.assign([{ partitionKey: 'p', rowKey: 'a%2Fb', etag: 'e1', timestamp: 'now', n: 4, 'odata.etag': 'x' }], { continuationToken: 'tok' }) as TablePage];
    expect(await store.query('items', 'p')).toEqual({ entities: [{ partition: 'p', row: 'a/b', etag: 'e1', n: 4 }], next: 'tok' });
    state.pages = [Object.assign([], { continuationToken: 'more' }) as TablePage];
    expect(await store.query('items', 'p')).toEqual({ entities: [], next: 'more' });
    state.pages = [Object.assign([], {}) as TablePage];
    expect(await store.query('items', 'p')).toEqual({ entities: [] });
  });

  it('asks Azure for the keys plus the selected properties only when select is given', async () => {
    const { store, client, state } = build();
    state.tableExists = true;
    await store.query('items', 'p', { select: ['a', 'b'] });
    expect(client.listEntities).toHaveBeenLastCalledWith({ queryOptions: { filter: "PartitionKey eq 'p'", select: ['PartitionKey', 'RowKey', 'a', 'b'] } });
    await store.query('items', 'p', { select: [], seqAbove: 1 });
    expect(client.listEntities).toHaveBeenLastCalledWith({ queryOptions: { filter: "PartitionKey eq 'p' and seq gt 1", select: ['PartitionKey', 'RowKey'] } });
    await store.query('items', 'p');
    expect(client.listEntities).toHaveBeenLastCalledWith({ queryOptions: { filter: "PartitionKey eq 'p'" } });
  });

  it('decodes a selected page that has no etag', async () => {
    const { store, state } = build();
    state.tableExists = true;
    state.pages = [Object.assign([{ partitionKey: 'p', rowKey: 'a%2Fb', n: 4, gone: null }], {}) as TablePage];
    expect(await store.query('items', 'p', { select: ['n', 'gone'] })).toStrictEqual({ entities: [{ partition: 'p', row: 'a/b', n: 4 }] });
  });

  it('asks for the page size and continuation it was given', async () => {
    const { store, client, state } = build();
    state.tableExists = true;
    const byPage = vi.fn(() => (async function* () {})());
    client.listEntities.mockReturnValueOnce({ byPage } as never);
    await store.query('items', 'p', { limit: 7, next: 'tok' });
    expect(byPage).toHaveBeenCalledWith({ maxPageSize: 7, continuationToken: 'tok' });
  });
});

describe('connection strings', () => {
  it('allows http only for Azurite', () => {
    expect(checkConnectionString('UseDevelopmentStorage=true')).toEqual({ insecure: true });
    expect(checkConnectionString('DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=k;TableEndpoint=http://127.0.0.1:10002/devstoreaccount1')).toEqual({ insecure: true });
    expect(checkConnectionString('DefaultEndpointsProtocol=https;AccountName=acct;AccountKey=k;EndpointSuffix=core.windows.net')).toEqual({ insecure: false });
    expect(() => checkConnectionString('DefaultEndpointsProtocol=http;AccountName=acct;AccountKey=SECRETKEY')).toThrow('https');
    expect(() => checkConnectionString('AccountName=acct;AccountKey=SECRETKEY;TableEndpoint=http://example.com/')).toThrow('https');
  });

  it('keeps the connection string out of the error', () => {
    try {
      checkConnectionString('DefaultEndpointsProtocol=http;AccountName=acct;AccountKey=SECRETKEY');
    } catch (error) {
      expect(String((error as Error).message)).not.toContain('SECRETKEY');
    }
  });

  it('builds the real client lazily without touching the network', () => {
    const store = createTableStore('UseDevelopmentStorage=true');
    expect(typeof store.get).toBe('function');
  });
});
