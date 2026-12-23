// The real TableStore on Azure Table Storage (@azure/data-tables). It behaves like MemoryStore:
// replace of a missing row conflicts, a delete of a missing row conflicts only with an etag or in a batch,
// and 409 / 412 are ConflictError. Missing tables are created on first use.
import { TableClient } from '@azure/data-tables';
import { ConflictError, type Entity, type TableName, type TableStore, type WriteOp } from './ports';

const MAX_TRANSACTION_OPS = 100;
const DEFAULT_LIMIT = 500;
const MAX_PAGE_SIZE = 1000;
const INT32_MAX = 2_147_483_647;
const AZURITE_ACCOUNT = 'devstoreaccount1';

type Wire = Record<string, unknown>;
export type TransactionAction = [string, Wire, ...unknown[]];
export interface TablePage extends Array<Wire> { continuationToken?: string }

/** The slice of TableClient this adapter uses, so tests can fake it. */
export interface TableClientLike {
  createTable(): Promise<unknown>;
  getEntity(partitionKey: string, rowKey: string): Promise<Wire>;
  createEntity(entity: Wire): Promise<unknown>;
  updateEntity(entity: Wire, mode: 'Replace' | 'Merge', options?: { etag?: string }): Promise<unknown>;
  upsertEntity(entity: Wire, mode: 'Replace' | 'Merge'): Promise<unknown>;
  deleteEntity(partitionKey: string, rowKey: string, options?: { etag?: string }): Promise<unknown>;
  submitTransaction(actions: TransactionAction[]): Promise<{ status?: number; subResponses?: Array<{ status?: number }> } | undefined>;
  listEntities(options?: { queryOptions?: { filter?: string; select?: string[] } }): {
    byPage(settings?: { maxPageSize?: number; continuationToken?: string }): AsyncIterableIterator<TablePage>;
  };
}

/** Table keys may not contain / \ # ? or control characters: percent-encoding is reversible and avoids all of them. */
export function encodeKey(value: string): string {
  return encodeURIComponent(value);
}
export function decodeKey(value: string): string {
  return decodeURIComponent(value);
}

/** Refuses http unless the connection string is Azurite's; returns whether the SDK must allow an insecure connection. */
export function checkConnectionString(connectionString: string): { insecure: boolean } {
  if (connectionString.toLowerCase().includes('usedevelopmentstorage=true')) return { insecure: true };
  const parts = new Map<string, string>();
  for (const piece of connectionString.split(';')) {
    const index = piece.indexOf('=');
    if (index > 0) parts.set(piece.slice(0, index).trim().toLowerCase(), piece.slice(index + 1).trim());
  }
  const endpoint = parts.get('tableendpoint');
  const insecure = endpoint !== undefined ? /^http:\/\//i.test(endpoint) : (parts.get('defaultendpointsprotocol') ?? '').toLowerCase() === 'http';
  if (insecure && parts.get('accountname') !== AZURITE_ACCOUNT) throw new Error('Table storage must be reached over https');
  return { insecure };
}

function statusOf(error: unknown): number | undefined {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' ? status : undefined;
}

function isTableMissing(error: unknown): boolean {
  if (statusOf(error) !== 404) return false;
  const candidate = error as { code?: unknown; details?: { odataError?: { code?: unknown } }; message?: unknown };
  if (candidate.code === 'TableNotFound' || candidate.details?.odataError?.code === 'TableNotFound') return true;
  return typeof candidate.message === 'string' && candidate.message.includes('TableNotFound');
}

function toWire(entity: Entity): Wire {
  const wire: Wire = { partitionKey: encodeKey(entity.partition), rowKey: encodeKey(entity.row) };
  for (const [key, value] of Object.entries(entity)) {
    if (key === 'partition' || key === 'row' || key === 'etag' || value === undefined) continue;
    // Integers outside the Int32 range are sent as Int64 so that their type in Azure is definite.
    wire[key] = typeof value === 'number' && Number.isInteger(value) && Math.abs(value) > INT32_MAX ? BigInt(value) : value;
  }
  return wire;
}

function fromWire(wire: Wire): Entity {
  const entity: Entity = { partition: decodeKey(String(wire.partitionKey)), row: decodeKey(String(wire.rowKey)) };
  if (typeof wire.etag === 'string') entity.etag = wire.etag;
  for (const [key, value] of Object.entries(wire)) {
    if (key === 'partitionKey' || key === 'rowKey' || key === 'etag' || key === 'timestamp' || key.startsWith('odata.')) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') entity[key] = value;
    else if (typeof value === 'bigint') entity[key] = Number(value);
  }
  return entity;
}

function quote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function numberLiteral(value: number): string {
  return Number.isInteger(value) && Math.abs(value) > INT32_MAX ? `${value}L` : String(value);
}

export function createTableStore(
  connectionString: string,
  options: { clientFor?: (table: TableName) => TableClientLike } = {},
): TableStore {
  const { insecure } = options.clientFor ? { insecure: false } : checkConnectionString(connectionString);
  const clients = new Map<TableName, TableClientLike>();
  const clientFor =
    options.clientFor ??
    ((table: TableName) =>
      TableClient.fromConnectionString(connectionString, table, insecure ? { allowInsecureConnection: true } : undefined) as unknown as TableClientLike);

  function client(table: TableName): TableClientLike {
    let existing = clients.get(table);
    if (!existing) clients.set(table, (existing = clientFor(table)));
    return existing;
  }

  /** Runs a call; when the table does not exist yet it creates the table and retries the call once. */
  async function withTable<T>(table: TableName, call: (c: TableClientLike) => Promise<T>): Promise<T> {
    try {
      return await call(client(table));
    } catch (error) {
      if (!isTableMissing(error)) throw error;
    }
    try {
      await client(table).createTable();
    } catch (error) {
      if (statusOf(error) !== 409) throw error;
    }
    return call(client(table));
  }

  function conflictFor(error: unknown, what: string): ConflictError | undefined {
    if (isTableMissing(error)) return undefined;
    const status = statusOf(error);
    return status === 409 || status === 412 || status === 404 ? new ConflictError(`${what} conflicts`) : undefined;
  }

  async function write(table: TableName, op: WriteOp): Promise<void> {
    const wire = toWire(op.entity);
    const { etag } = op.entity;
    try {
      await withTable(table, (c) => {
        switch (op.kind) {
          case 'insert':
            return c.createEntity(wire);
          case 'replace':
            return c.updateEntity(wire, 'Replace', etag !== undefined ? { etag } : undefined);
          case 'upsert':
            return c.upsertEntity(wire, 'Replace');
          case 'delete':
            return c.deleteEntity(String(wire.partitionKey), String(wire.rowKey), etag !== undefined ? { etag } : undefined);
        }
      });
    } catch (error) {
      if (op.kind === 'delete' && statusOf(error) === 404 && !isTableMissing(error) && etag === undefined) return;
      const conflict = conflictFor(error, `${table} ${op.kind}`);
      if (conflict) throw conflict;
      throw error;
    }
  }

  function action(op: WriteOp): TransactionAction {
    const wire = toWire(op.entity);
    switch (op.kind) {
      case 'insert':
        return ['create', wire];
      case 'replace':
        return ['update', wire, 'Replace', op.entity.etag !== undefined ? { etag: op.entity.etag } : undefined];
      case 'upsert':
        return ['upsert', wire, 'Replace'];
      case 'delete':
        // submitTransaction ignores the etag of a batch delete, so a delete that asked for one could remove a changed row.
        if (op.entity.etag !== undefined) throw new Error('A batch delete cannot check an etag');
        return ['delete', wire];
    }
  }

  return {
    async get(table, partition, row) {
      try {
        const wire = await withTable(table, (c) => c.getEntity(encodeKey(partition), encodeKey(row)));
        return fromWire(wire);
      } catch (error) {
        if (statusOf(error) === 404) return undefined;
        throw error;
      }
    },

    write,

    async transact(table, ops) {
      if (ops.length > MAX_TRANSACTION_OPS) throw new Error(`A transaction takes at most ${MAX_TRANSACTION_OPS} operations`);
      const first = ops[0];
      if (!first) return;
      const seen = new Set<string>();
      for (const op of ops) {
        if (op.entity.partition !== first.entity.partition) throw new Error('A transaction stays in one partition');
        if (seen.has(op.entity.row)) throw new Error('A transaction holds one operation per row');
        seen.add(op.entity.row);
      }
      const actions = ops.map(action);
      try {
        const result = await withTable(table, (c) => c.submitTransaction(actions));
        const failed = result?.subResponses?.find((sub) => (sub.status ?? 0) >= 400);
        if (failed) throw Object.assign(new Error('batch failed'), { statusCode: failed.status });
      } catch (error) {
        // Inside a batch every 404 (a row that is missing) is a conflict.
        const conflict = conflictFor(error, `${table} batch`);
        if (conflict) throw conflict;
        throw error;
      }
    },

    async query(table, partition, queryOptions = {}) {
      const limit = Math.min(queryOptions.limit ?? DEFAULT_LIMIT, MAX_PAGE_SIZE);
      let filter = `PartitionKey eq ${quote(encodeKey(partition))}`;
      if (queryOptions.seqAbove !== undefined) filter += ` and seq gt ${numberLiteral(queryOptions.seqAbove)}`;
      const page = await withTable(table, async (c) => {
        const settings: { maxPageSize: number; continuationToken?: string } = { maxPageSize: limit };
        if (queryOptions.next !== undefined) settings.continuationToken = queryOptions.next;
        const queryOptionsWire: { filter: string; select?: string[] } = { filter };
        if (queryOptions.select !== undefined) queryOptionsWire.select = ['PartitionKey', 'RowKey', ...queryOptions.select];
        const iterator = c.listEntities({ queryOptions: queryOptionsWire }).byPage(settings);
        const first = await iterator.next();
        return first.done ? undefined : first.value;
      });
      const entities = (page ?? []).map((wire) => fromWire(wire));
      // Azure may send a short or empty page together with a continuation token: pass the token on.
      return page?.continuationToken ? { entities, next: page.continuationToken } : { entities };
    },
  };
}
