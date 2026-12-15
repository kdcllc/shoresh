// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { SyncChange } from '../../../src/domain/api';
import { AccountGoneError, BadCursorError, CHUNK_CHARS, COUNTER_ROW, decodeCursor, deleteAllItems, encodeCursor, MAX_LIVE_ROWS, pullChanges, pushChanges, SyncBusyError } from './items';
import { MemoryStore } from './memoryStore';
import { ConflictError, type Deps, type Entity, type TableName, type TableStore, type WriteOp } from './ports';

const ACCOUNT = 'account-a';
const T0 = Date.UTC(2026, 0, 1);

/** Every account row exists, with `deleting` set for the accounts in `deleting` and missing for those in `gone`. */
class AccountStore extends MemoryStore {
  deleting = new Set<string>();
  gone = new Set<string>();
  override async get(table: TableName, partition: string, row: string): Promise<Entity | undefined> {
    if (table === 'accounts' && partition === 'account') {
      if (this.gone.has(row)) return undefined;
      return { partition, row, email: 'a@example.com', ...(this.deleting.has(row) ? { deleting: true } : {}) };
    }
    return super.get(table, partition, row);
  }
}

function makeDeps(store: TableStore = new AccountStore()) {
  const clock = { time: T0 + 3_600_000 };
  const deps: Deps = { store, mailer: { sendCode: async () => 'sent' }, now: () => new Date(clock.time), baseUrl: 'https://shoresh.example', fetch };
  return { deps, clock, store };
}

function at(minutes: number): string {
  return new Date(T0 + minutes * 60_000).toISOString();
}

function change(id: string, minutes: number, extra: Record<string, unknown> = {}, table = 'words'): SyncChange {
  return { table: table as SyncChange['table'], id, changedAt: at(minutes), row: { id, ...extra } };
}

function gone(id: string, minutes: number, table = 'words'): SyncChange {
  return { table: table as SyncChange['table'], id, changedAt: at(minutes), row: null };
}

async function pullAll(deps: Deps, account: string, since = 0) {
  const rows = new Map<string, unknown>();
  let page = await pullChanges(deps, account, since);
  for (;;) {
    for (const item of page.changes) rows.set(`${item.table}:${item.id}`, item.row);
    if (!page.next) return { rows, seq: page.seq };
    const cursor = decodeCursor(page.next);
    page = await pullChanges(deps, account, since, cursor);
  }
}

/** A store that records every transaction and can be told to fail or to run code first. */
class SpyStore extends AccountStore {
  transactions: WriteOp[][] = [];
  beforeTransact: (() => Promise<void>) | undefined;
  alwaysConflict = false;
  emptyFirstPage = false;
  limits: number[] = [];
  queryError: unknown;
  override async transact(table: TableName, ops: WriteOp[]): Promise<void> {
    this.transactions.push(ops);
    if (this.alwaysConflict) throw new ConflictError('busy');
    await this.beforeTransact?.();
    return super.transact(table, ops);
  }
  override async query(table: TableName, partition: string, options: { seqAbove?: number; limit?: number; next?: string } = {}) {
    if (table === 'items') this.limits.push(options.limit ?? 500);
    if (this.queryError !== undefined && options.next !== undefined) throw this.queryError;
    if (this.emptyFirstPage && options.next === undefined) return { entities: [], next: '' };
    return super.query(table, partition, options);
  }
}

describe('pushChanges', () => {
  it('stores rows and the counter, and pulls them back', async () => {
    const { deps } = makeDeps();
    const result = await pushChanges(deps, ACCOUNT, [change('w1', 1, { text: 'שלום' }), change('s1', 1, {}, 'stories')]);
    expect(result).toEqual({ seq: 2, rejected: [] });
    const counter = await deps.store.get('items', ACCOUNT, COUNTER_ROW);
    expect(counter).toMatchObject({ last: 2, live: 2 });
    const pulled = await pullAll(deps, ACCOUNT);
    expect(pulled.rows.get('words:w1')).toEqual({ id: 'w1', text: 'שלום' });
    expect(pulled.seq).toBe(2);
  });

  it('splits a story over 64 KB into properties of at most 32,000 characters and round-trips it', async () => {
    const { deps } = makeDeps();
    const text = 'א'.repeat(100_000);
    await pushChanges(deps, ACCOUNT, [change('big', 1, { text }, 'stories')]);
    const stored = await deps.store.get('items', ACCOUNT, 'stories:big');
    expect(stored?.n).toBe(4);
    for (const [key, value] of Object.entries(stored ?? {})) if (/^d\d+$/.test(key)) expect((value as string).length).toBeLessThanOrEqual(CHUNK_CHARS);
    const pulled = await pullAll(deps, ACCOUNT);
    expect(pulled.rows.get('stories:big')).toEqual({ id: 'big', text });
  });

  it('rejects a row over 400,000 characters as too-large and still stores the rest', async () => {
    const { deps } = makeDeps();
    const result = await pushChanges(deps, ACCOUNT, [change('big', 1, { text: 'x'.repeat(400_000) }, 'stories'), change('w1', 1)]);
    expect(result.rejected).toEqual([{ table: 'stories', id: 'big', reason: 'too-large' }]);
    expect(await deps.store.get('items', ACCOUNT, 'stories:big')).toBeUndefined();
    expect(await deps.store.get('items', ACCOUNT, 'words:w1')).toBeDefined();
    const ok = await pushChanges(deps, ACCOUNT, [change('edge', 1, { text: 'x'.repeat(400_000 - '{"id":"edge","text":""}'.length) }, 'stories')]);
    expect(ok.rejected).toEqual([]);
  });

  it('never replaces a newer change with an older one, in either order of arrival', async () => {
    const { deps } = makeDeps();
    await pushChanges(deps, ACCOUNT, [change('a', 5, { v: 'new' })]);
    const late = await pushChanges(deps, ACCOUNT, [change('a', 2, { v: 'old' })]);
    expect(late.rejected).toEqual([]);
    expect((await pullAll(deps, ACCOUNT)).rows.get('words:a')).toEqual({ id: 'a', v: 'new' });
    await pushChanges(deps, ACCOUNT, [change('b', 2, { v: 'old' })]);
    await pushChanges(deps, ACCOUNT, [change('b', 5, { v: 'new' })]);
    expect((await pullAll(deps, ACCOUNT)).rows.get('words:b')).toEqual({ id: 'b', v: 'new' });
    // An older deletion does not remove a newer row, and an equal time is skipped too.
    await pushChanges(deps, ACCOUNT, [gone('a', 3), change('b', 5, { v: 'same time' })]);
    const rows = (await pullAll(deps, ACCOUNT)).rows;
    expect(rows.get('words:a')).toEqual({ id: 'a', v: 'new' });
    expect(rows.get('words:b')).toEqual({ id: 'b', v: 'new' });
  });

  it('writes a skipped change nowhere: the sequence does not move', async () => {
    const { deps } = makeDeps();
    await pushChanges(deps, ACCOUNT, [change('a', 5)]);
    expect(await pushChanges(deps, ACCOUNT, [change('a', 4)])).toEqual({ seq: 1, rejected: [] });
    expect(await pushChanges(deps, ACCOUNT, [])).toEqual({ seq: 1, rejected: [] });
  });

  it('keeps the newest of the same row twice in one push', async () => {
    const { deps } = makeDeps();
    const result = await pushChanges(deps, ACCOUNT, [change('a', 4, { v: 'newer' }), change('a', 2, { v: 'older' })]);
    expect(result.seq).toBe(1);
    expect((await pullAll(deps, ACCOUNT)).rows.get('words:a')).toEqual({ id: 'a', v: 'newer' });
  });

  it('stores a time in the future as the server time, also a year like +275760', async () => {
    const { deps, clock } = makeDeps();
    await pushChanges(deps, ACCOUNT, [
      { table: 'words', id: 'f1', changedAt: '+275760-09-13T00:00:00.000Z', row: { id: 'f1' } },
      { table: 'words', id: 'f2', changedAt: '2999-01-01T00:00:00.000Z', row: { id: 'f2' } },
    ]);
    for (const id of ['f1', 'f2']) expect((await deps.store.get('items', ACCOUNT, `words:${id}`))?.changedAt).toBe(new Date(clock.time).toISOString());
    // The clamped time is the stored one: a device's later honest edit still wins.
    clock.time += 60_000;
    await pushChanges(deps, ACCOUNT, [change('f1', 61, { v: 2 })]);
    expect((await deps.store.get('items', ACCOUNT, 'words:f1'))?.changedAt).toBe(at(61));
  });

  it('rejects invalid changes without failing the others', async () => {
    const { deps } = makeDeps();
    const bad = [
      { table: 'nope', id: 'x', changedAt: at(1), row: { id: 'x' } },
      { table: 'words', changedAt: at(1), row: { id: 'x' } },
      { table: 'words', id: '', changedAt: at(1), row: { id: '' } },
      { table: 'words', id: 'i'.repeat(201), changedAt: at(1), row: { id: 'i'.repeat(201) } },
      { table: 'words', id: 'bell\u0007', changedAt: at(1), row: { id: 'bell\u0007' } },
      { table: 'words', id: 'x', changedAt: '2026-02-31T00:00:00.000Z', row: { id: 'x' } },
      { table: 'words', id: 'x', changedAt: '2026-01-01T24:00:00.000Z', row: { id: 'x' } },
      { table: 'words', id: 'x', changedAt: 'yesterday', row: { id: 'x' } },
      { table: 'words', id: 'x', changedAt: 5, row: { id: 'x' } },
      { table: 'words', id: 'x', changedAt: at(1), row: { id: 'other' } },
      { table: 'words', id: 'x', changedAt: at(1), row: 'text' },
      { table: 'words', id: 'x', changedAt: at(1) },
      'nonsense',
      null,
    ];
    const result = await pushChanges(deps, ACCOUNT, [...bad, change('good', 1)]);
    expect(result.rejected).toHaveLength(bad.length);
    expect(result.rejected.every((entry) => entry.reason === 'invalid')).toBe(true);
    expect(result.seq).toBe(1);
    expect([...(await pullAll(deps, ACCOUNT)).rows.keys()]).toEqual(['words:good']);
    const ok = await pushChanges(deps, ACCOUNT, [change('i'.repeat(200), 1)]);
    expect(ok.rejected).toEqual([]);
  });

  it('accepts ids with / \\ # ? because the adapter encodes keys', async () => {
    const { deps } = makeDeps();
    const ids = ['a/b', 'a\\b', 'a#b', 'a?b'];
    const result = await pushChanges(deps, ACCOUNT, ids.map((id) => change(id, 1)));
    expect(result.rejected).toEqual([]);
    expect([...(await pullAll(deps, ACCOUNT)).rows.keys()].sort()).toEqual(ids.map((id) => `words:${id}`).sort());
  });

  it('rejects an id the store cannot hold (200 Hebrew letters, a lone surrogate) and stores the row beside it', async () => {
    const { deps } = makeDeps();
    const hebrew = 'א'.repeat(200);
    const lone = `x\ud83d`;
    const result = await pushChanges(deps, ACCOUNT, [change(hebrew, 1), change(lone, 1), change('good', 1)]);
    expect(result.rejected).toEqual([{ table: 'words', id: hebrew, reason: 'invalid' }, { table: 'words', id: lone, reason: 'invalid' }]);
    expect([...(await pullAll(deps, ACCOUNT)).rows.keys()]).toEqual(['words:good']);
    expect((await pushChanges(deps, ACCOUNT, [change('ב'.repeat(80), 1)])).rejected).toEqual([]);
  });

  it('never ends a chunk in the first half of a surrogate pair', async () => {
    const { deps } = makeDeps();
    const prefix = '{"id":"e","text":"'.length;
    const text = `${'x'.repeat(CHUNK_CHARS - 1 - prefix)}😀${'y'.repeat(100)}`;
    expect(JSON.stringify({ id: 'e', text }).charCodeAt(CHUNK_CHARS - 1)).toBe(0xd83d);
    await pushChanges(deps, ACCOUNT, [change('e', 1, { text }, 'stories')]);
    const stored = await deps.store.get('items', ACCOUNT, 'stories:e');
    for (let index = 0; index < Number(stored?.n); index += 1) {
      const piece = String(stored?.[`d${index}`]);
      expect(piece.length).toBeLessThanOrEqual(CHUNK_CHARS);
      const last = piece.charCodeAt(piece.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    }
    expect((await pullAll(deps, ACCOUNT)).rows.get('stories:e')).toEqual({ id: 'e', text });
  });

  it('compares duplicates by the time sent, not the clamped one: two future times, newest first', async () => {
    const { deps, clock } = makeDeps();
    const later = { table: 'words', id: 'f', changedAt: '2999-06-01T00:00:00.000Z', row: { id: 'f', v: 'later' } };
    const sooner = { table: 'words', id: 'f', changedAt: '2999-01-01T00:00:00.000Z', row: { id: 'f', v: 'sooner' } };
    await pushChanges(deps, ACCOUNT, [later, sooner]);
    expect((await pullAll(deps, ACCOUNT)).rows.get('words:f')).toEqual({ id: 'f', v: 'later' });
    expect((await deps.store.get('items', ACCOUNT, 'words:f'))?.changedAt).toBe(new Date(clock.time).toISOString());
  });

  it('accepts ids that contain a colon', async () => {
    const { deps } = makeDeps();
    await pushChanges(deps, ACCOUNT, [change('a:b', 1)]);
    expect((await pullAll(deps, ACCOUNT)).rows.get('words:a:b')).toEqual({ id: 'a:b' });
  });

  it('refuses a new live row over 60,000 but accepts edits and deletions', async () => {
    const { deps } = makeDeps();
    await deps.store.write('items', { kind: 'insert', entity: { partition: ACCOUNT, row: COUNTER_ROW, last: 5, live: MAX_LIVE_ROWS - 1 } });
    const first = await pushChanges(deps, ACCOUNT, [change('n1', 1), change('n2', 1)]);
    expect(first.rejected).toEqual([{ table: 'words', id: 'n2', reason: 'quota' }]);
    expect(await deps.store.get('items', ACCOUNT, COUNTER_ROW)).toMatchObject({ last: 6, live: MAX_LIVE_ROWS });
    const second = await pushChanges(deps, ACCOUNT, [change('n1', 2, { v: 2 }), gone('n1', 3)]);
    expect(second.rejected).toEqual([]);
    expect(await deps.store.get('items', ACCOUNT, COUNTER_ROW)).toMatchObject({ live: MAX_LIVE_ROWS - 1 });
    const third = await pushChanges(deps, ACCOUNT, [gone('never-seen', 3), change('n2', 4)]);
    expect(third.rejected).toEqual([]);
    expect(await deps.store.get('items', ACCOUNT, COUNTER_ROW)).toMatchObject({ live: MAX_LIVE_ROWS });
  });

  it('keeps every transaction at 100 operations with the counter, and under 4 MiB', async () => {
    const store = new SpyStore();
    const { deps } = makeDeps(store);
    await pushChanges(deps, ACCOUNT, Array.from({ length: 99 }, (_, index) => change(`w${index}`, 1)));
    expect(store.transactions).toHaveLength(1);
    expect(store.transactions[0]).toHaveLength(100);
    expect(store.transactions[0]?.some((op) => op.entity.row === COUNTER_ROW)).toBe(true);

    store.transactions = [];
    const result = await pushChanges(deps, ACCOUNT, Array.from({ length: 20 }, (_, index) => change(`s${index}`, 1, { text: 'x'.repeat(300_000) }, 'stories')));
    expect(result.rejected).toEqual([]);
    expect(store.transactions.length).toBeGreaterThan(1);
    for (const ops of store.transactions) {
      expect(ops.some((op) => op.entity.row === COUNTER_ROW)).toBe(true);
      const size = ops.reduce((sum, op) => sum + Object.values(op.entity).reduce<number>((inner, value) => inner + (typeof value === 'string' ? Buffer.byteLength(value) : 8), 0), 0);
      expect(size).toBeLessThan(4 * 1024 * 1024);
    }
    expect(result.seq).toBe(119);
    expect((await pullAll(deps, ACCOUNT)).rows.size).toBe(119);
  });

  it('lets two concurrent pushes both survive with different sequence numbers', async () => {
    const { deps } = makeDeps();
    const [one, two] = await Promise.all([pushChanges(deps, ACCOUNT, [change('a', 1)]), pushChanges(deps, ACCOUNT, [change('b', 1)])]);
    expect(new Set([one.seq, two.seq]).size).toBe(2);
    expect(Math.max(one.seq, two.seq)).toBe(2);
    expect([...(await pullAll(deps, ACCOUNT)).rows.keys()].sort()).toEqual(['words:a', 'words:b']);
    const a = await deps.store.get('items', ACCOUNT, 'words:a');
    const b = await deps.store.get('items', ACCOUNT, 'words:b');
    expect(a?.seq).not.toBe(b?.seq);
  });

  it('lets two concurrent pushes survive also when the counter already exists', async () => {
    const { deps } = makeDeps();
    await pushChanges(deps, ACCOUNT, [change('first', 1)]);
    const [one, two] = await Promise.all([pushChanges(deps, ACCOUNT, [change('a', 1)]), pushChanges(deps, ACCOUNT, [change('b', 1)])]);
    expect(new Set([one.seq, two.seq]).size).toBe(2);
    expect(Math.max(one.seq, two.seq)).toBe(3);
    expect((await pullAll(deps, ACCOUNT)).rows.size).toBe(3);
  });

  it('removes what a push left in an account that is gone or being deleted, and answers AccountGoneError', async () => {
    for (const mode of ['gone', 'deleting'] as const) {
      const store = new SpyStore();
      const { deps } = makeDeps(store);
      store[mode].add(ACCOUNT);
      await expect(pushChanges(deps, ACCOUNT, [change('a', 1), change('b', 1)])).rejects.toBeInstanceOf(AccountGoneError);
      expect((await store.query('items', ACCOUNT)).entities).toEqual([]);
    }
  });

  it('also cleans up when a later group fails after an earlier one was stored', async () => {
    const store = new SpyStore();
    const { deps } = makeDeps(store);
    let transactions = 0;
    store.beforeTransact = async () => {
      transactions += 1;
      if (transactions === 1) store.gone.add(ACCOUNT);
      if (transactions === 2) throw new Error('store down');
    };
    const big = Array.from({ length: 12 }, (_, index) => change(`s${index}`, 1, { text: 'x'.repeat(300_000) }, 'stories'));
    await expect(pushChanges(deps, ACCOUNT, big)).rejects.toBeInstanceOf(AccountGoneError);
    expect((await store.query('items', ACCOUNT)).entities).toEqual([]);
  });

  it('retries after a conflict, and answers busy after 5 attempts', async () => {
    const store = new SpyStore();
    const { deps } = makeDeps(store);
    let injected = 0;
    store.beforeTransact = async () => {
      if (injected++ < 2) await deps.store.write('items', { kind: 'upsert', entity: { partition: ACCOUNT, row: COUNTER_ROW, last: 0, live: 0 } });
    };
    await pushChanges(deps, ACCOUNT, [change('a', 1)]);
    expect(store.transactions).toHaveLength(3);

    const busy = new SpyStore();
    busy.alwaysConflict = true;
    const other = makeDeps(busy);
    await expect(pushChanges(other.deps, ACCOUNT, [change('a', 1)])).rejects.toBeInstanceOf(SyncBusyError);
    expect(busy.transactions).toHaveLength(5);
  });
});

describe('pullChanges', () => {
  it('lets two devices converge on adds, edits and deletions', async () => {
    const { deps } = makeDeps();
    const phone = new Map<string, unknown>();
    const laptop = new Map<string, unknown>();
    let phoneSeq = 0;
    let laptopSeq = 0;
    const sync = async (rows: Map<string, unknown>, seq: number, sent: SyncChange[]) => {
      const pushed = await pushChanges(deps, ACCOUNT, sent);
      const pulled = await pullAll(deps, ACCOUNT, seq);
      for (const [key, row] of pulled.rows) {
        if (row === null) rows.delete(key);
        else rows.set(key, row);
      }
      return Math.max(pulled.seq, pushed.seq);
    };
    phoneSeq = await sync(phone, phoneSeq, [change('a', 1, { v: 1 }), change('b', 1, { v: 1 })]);
    laptopSeq = await sync(laptop, laptopSeq, [change('c', 2, { v: 1 })]);
    phoneSeq = await sync(phone, phoneSeq, [change('b', 3, { v: 2 })]);
    laptopSeq = await sync(laptop, laptopSeq, [gone('a', 4)]);
    phoneSeq = await sync(phone, phoneSeq, []);
    laptopSeq = await sync(laptop, laptopSeq, []);
    expect(laptopSeq).toBe(phoneSeq);
    expect([...phone.entries()].sort()).toEqual([...laptop.entries()].sort());
    expect([...phone.keys()].sort()).toEqual(['words:b', 'words:c']);
    expect(phone.get('words:b')).toEqual({ id: 'b', v: 2 });
  });

  it('returns deletions as row null and only rows above since', async () => {
    const { deps } = makeDeps();
    await pushChanges(deps, ACCOUNT, [change('a', 1), change('b', 1)]);
    await pushChanges(deps, ACCOUNT, [gone('a', 2)]);
    const page = await pullChanges(deps, ACCOUNT, 2);
    expect(page.changes).toEqual([{ table: 'words', id: 'a', changedAt: at(2), row: null }]);
    expect(page.seq).toBe(3);
    expect((await pullChanges(deps, ACCOUNT, 3)).changes).toEqual([]);
  });

  it('pages by 500, keeps seq from before the first page, and misses nothing pushed in between', async () => {
    const { deps } = makeDeps();
    for (let start = 0; start < 1200; start += 99) {
      await pushChanges(deps, ACCOUNT, Array.from({ length: Math.min(99, 1200 - start) }, (_, index) => change(`w${String(start + index).padStart(4, '0')}`, 1)));
    }
    const first = await pullChanges(deps, ACCOUNT, 0);
    expect(first.changes).toHaveLength(500);
    expect(first.seq).toBe(1200);
    expect(first.next).toBeDefined();
    // A push lands between two pages: it sorts before the cursor, so this pull cannot see it.
    await pushChanges(deps, ACCOUNT, [change('w0000', 5, { v: 'edited' })]);
    const second = await pullChanges(deps, ACCOUNT, 0, decodeCursor(first.next ?? ''));
    expect(second.changes).toHaveLength(500);
    expect(second.seq).toBe(1200);
    const third = await pullChanges(deps, ACCOUNT, 0, decodeCursor(second.next ?? ''));
    expect(third.changes).toHaveLength(200);
    expect(third.next).toBeUndefined();
    expect(third.seq).toBe(1200);
    const seen = [...first.changes, ...second.changes, ...third.changes].find((item) => item.id === 'w0000');
    expect(seen?.row).toEqual({ id: 'w0000' });
    // The client saves seq 1200 and the next pull gets the edit.
    const next = await pullChanges(deps, ACCOUNT, third.seq);
    expect(next.changes.map((item) => item.id)).toEqual(['w0000']);
    expect(next.changes[0]?.row).toEqual({ id: 'w0000', v: 'edited' });
  });

  it('pages by size and follows next past an empty page', async () => {
    const store = new SpyStore();
    const { deps } = makeDeps(store);
    await pushChanges(deps, ACCOUNT, Array.from({ length: 12 }, (_, index) => change(`s${String(index).padStart(2, '0')}`, 1, { text: 'x'.repeat(300_000) }, 'stories')));
    const first = await pullChanges(deps, ACCOUNT, 0);
    expect(first.changes).toHaveLength(10);
    expect(first.next).toBeDefined();
    const second = await pullChanges(deps, ACCOUNT, 0, decodeCursor(first.next ?? ''));
    expect(second.changes).toHaveLength(2);
    expect(second.next).toBeUndefined();

    store.emptyFirstPage = true;
    const afterEmpty = await pullChanges(deps, ACCOUNT, 0);
    expect(afterEmpty.changes.length).toBeGreaterThan(0);
  });

  it('asks the store for 10 rows first, then up to 100, fewer when rows are large', async () => {
    const store = new SpyStore();
    const { deps } = makeDeps(store);
    for (let start = 0; start < 300; start += 99) await pushChanges(deps, ACCOUNT, Array.from({ length: Math.min(99, 300 - start) }, (_, index) => change(`w${String(start + index).padStart(3, '0')}`, 1)));
    store.limits = [];
    expect((await pullChanges(deps, ACCOUNT, 0)).changes).toHaveLength(300);
    expect(store.limits.slice(0, 2)).toEqual([10, 100]);

    const big = new SpyStore();
    const other = makeDeps(big);
    await pushChanges(other.deps, ACCOUNT, Array.from({ length: 30 }, (_, index) => change(`s${String(index).padStart(2, '0')}`, 1, { text: 'x'.repeat(100_000) }, 'stories')));
    big.limits = [];
    const page = await pullChanges(other.deps, ACCOUNT, 0);
    expect(big.limits[0]).toBe(10);
    expect(big.limits[1]).toBeGreaterThanOrEqual(1);
    expect(big.limits[1]).toBeLessThanOrEqual(10);
    expect(page.changes.length).toBeLessThanOrEqual(25);
    expect(page.next).toBeDefined();
  });

  it('counts the size of a page in bytes, not characters', async () => {
    const store = new SpyStore();
    const { deps } = makeDeps(store);
    // 11 rows of 100,000 Hebrew letters: 1,155,000 characters but 2,310,000 bytes.
    await pushChanges(deps, ACCOUNT, Array.from({ length: 11 }, (_, index) => change(`h${String(index).padStart(2, '0')}`, 1, { text: 'א'.repeat(105_000) }, 'stories')));
    const page = await pullChanges(deps, ACCOUNT, 0);
    expect(page.changes.length).toBeLessThan(11);
    expect(page.next).toBeDefined();
  });

  it('turns a garbage store token in next into BadCursorError, and leaves other store errors alone', async () => {
    const store = new SpyStore();
    const { deps } = makeDeps(store);
    await pushChanges(deps, ACCOUNT, [change('a', 1)]);
    const cursor = decodeCursor(encodeCursor({ since: 0, seq: 1, token: 'garbage' }));
    for (const error of [new SyntaxError('bad json'), Object.assign(new Error('bad request'), { statusCode: 400 })]) {
      store.queryError = error;
      await expect(pullChanges(deps, ACCOUNT, 0, cursor)).rejects.toBeInstanceOf(BadCursorError);
    }
    for (const error of [Object.assign(new Error('unavailable'), { statusCode: 503 }), new Error('boom')]) {
      store.queryError = error;
      await expect(pullChanges(deps, ACCOUNT, 0, cursor)).rejects.toBe(error);
    }
    // Without a client token a 400 from the store is a real error.
    store.queryError = undefined;
    expect((await pullChanges(deps, ACCOUNT, 0)).changes).toHaveLength(1);
  });

  it('round-trips and checks the cursor', () => {
    expect(decodeCursor(encodeCursor({ since: 3, seq: 9, token: 'words:a' }))).toEqual({ since: 3, seq: 9, token: 'words:a' });
    for (const bad of ['', '!!!', Buffer.from('[]').toString('base64url'), Buffer.from('{"s":-1,"q":1,"t":""}').toString('base64url'), Buffer.from('{"s":1,"q":1.5,"t":""}').toString('base64url'), Buffer.from('{"s":1,"q":1,"t":5}').toString('base64url')]) {
      expect(decodeCursor(bad)).toBeUndefined();
    }
  });

  it('never returns another account\'s rows', async () => {
    const { deps } = makeDeps();
    await pushChanges(deps, 'account-a', [change('a', 1)]);
    await pushChanges(deps, 'account-b', [change('b', 1)]);
    expect([...(await pullAll(deps, 'account-a')).rows.keys()]).toEqual(['words:a']);
    expect([...(await pullAll(deps, 'account-b')).rows.keys()]).toEqual(['words:b']);
  });
});

describe('deleteAllItems', () => {
  it('removes every row of the account, the counter included, and leaves another account alone', async () => {
    const { deps } = makeDeps();
    await pushChanges(deps, 'account-a', Array.from({ length: 250 }, (_, index) => change(`w${index}`, 1)));
    await pushChanges(deps, 'account-b', [change('b', 1)]);
    await pushChanges(deps, 'account-a', [gone('w1', 2)]);
    expect(await deleteAllItems(deps, 'account-a', () => false)).toBe(true);
    expect((await deps.store.query('items', 'account-a')).entities).toEqual([]);
    expect(await deps.store.get('items', 'account-a', COUNTER_ROW)).toBeUndefined();
    expect((await pullAll(deps, 'account-b')).rows.size).toBe(1);
  });

  it('stops when told to and continues on the next call; rows already gone do not break it', async () => {
    const { deps } = makeDeps();
    await pushChanges(deps, ACCOUNT, Array.from({ length: 150 }, (_, index) => change(`w${index}`, 1)));
    let calls = 0;
    expect(await deleteAllItems(deps, ACCOUNT, () => ++calls > 1)).toBe(false);
    expect((await deps.store.query('items', ACCOUNT)).entities.length).toBeGreaterThan(0);
    expect(await deleteAllItems(deps, ACCOUNT, () => false)).toBe(true);
    expect(await deleteAllItems(deps, ACCOUNT, () => false)).toBe(true);
  });

  it('makes a second pass: a row written behind the cursor during the first pass is removed too', async () => {
    const store = new SpyStore();
    const { deps } = makeDeps(store);
    await pushChanges(deps, ACCOUNT, Array.from({ length: 150 }, (_, index) => change(`w${String(index + 10).padStart(3, '0')}`, 1)));
    let injected = false;
    store.beforeTransact = async () => {
      if (injected) return;
      injected = true;
      // Sorts before everything the first pass has left to visit.
      await store.write('items', { kind: 'upsert', entity: { partition: ACCOUNT, row: 'words:a-late', changedAt: at(1), deleted: true, seq: 999 } });
    };
    expect(await deleteAllItems(deps, ACCOUNT, () => false)).toBe(true);
    expect((await store.query('items', ACCOUNT)).entities).toEqual([]);
  });

  it('copes with a row that vanishes between listing and deleting', async () => {
    const store = new SpyStore();
    const { deps } = makeDeps(store);
    await pushChanges(deps, ACCOUNT, [change('a', 1), change('b', 1)]);
    store.beforeTransact = async () => {
      await store.write('items', { kind: 'delete', entity: { partition: ACCOUNT, row: 'words:a' } });
    };
    expect(await deleteAllItems(deps, ACCOUNT, () => false)).toBe(true);
    expect((await store.query('items', ACCOUNT)).entities).toEqual([]);
  });
});
