// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MemoryStore } from './memoryStore';
import { ConflictError, type WriteOp } from './ports';

const ent = (row: string, extra: Record<string, string | number> = {}, partition = 'p') => ({ partition, row, ...extra });
const op = (kind: WriteOp['kind'], entity: WriteOp['entity']): WriteOp => ({ kind, entity });

describe('MemoryStore write', () => {
  it('inserts, reads back with an etag, and refuses a second insert', async () => {
    const store = new MemoryStore();
    await store.write('items', op('insert', ent('a', { v: 1 })));
    const got = await store.get('items', 'p', 'a');
    expect(got).toMatchObject({ partition: 'p', row: 'a', v: 1 });
    expect(got?.etag).toBeTruthy();
    await expect(store.write('items', op('insert', ent('a')))).rejects.toBeInstanceOf(ConflictError);
  });

  it('keeps tables and partitions apart', async () => {
    const store = new MemoryStore();
    await store.write('items', op('insert', ent('a')));
    expect(await store.get('codes', 'p', 'a')).toBeUndefined();
    expect(await store.get('items', 'q', 'a')).toBeUndefined();
  });

  it('replaces with the matching etag, gives a new etag, and refuses a stale one', async () => {
    const store = new MemoryStore();
    await store.write('items', op('insert', ent('a', { v: 1 })));
    const first = await store.get('items', 'p', 'a');
    await store.write('items', op('replace', { ...ent('a', { v: 2 }), etag: first?.etag }));
    const second = await store.get('items', 'p', 'a');
    expect(second?.v).toBe(2);
    expect(second?.etag).not.toBe(first?.etag);
    await expect(store.write('items', op('replace', { ...ent('a', { v: 3 }), etag: first?.etag }))).rejects.toBeInstanceOf(ConflictError);
    expect((await store.get('items', 'p', 'a'))?.v).toBe(2);
  });

  it('replaces without an etag, and refuses to replace a missing row', async () => {
    const store = new MemoryStore();
    await expect(store.write('items', op('replace', ent('a')))).rejects.toBeInstanceOf(ConflictError);
    await store.write('items', op('insert', ent('a', { v: 1 })));
    await store.write('items', op('replace', ent('a', { v: 2 })));
    expect((await store.get('items', 'p', 'a'))?.v).toBe(2);
  });

  it('replace drops properties the new entity lacks, upsert creates or overwrites', async () => {
    const store = new MemoryStore();
    await store.write('items', op('upsert', ent('a', { v: 1, w: 1 })));
    await store.write('items', op('upsert', ent('a', { v: 2 })));
    const got = await store.get('items', 'p', 'a');
    expect(got?.v).toBe(2);
    expect(got).not.toHaveProperty('w');
  });

  it('deletes, honours a stale etag, and tolerates a missing row without one', async () => {
    const store = new MemoryStore();
    await store.write('items', op('insert', ent('a')));
    await expect(store.write('items', op('delete', { ...ent('a'), etag: 'W/"nope"' }))).rejects.toBeInstanceOf(ConflictError);
    expect(await store.get('items', 'p', 'a')).toBeDefined();
    const current = await store.get('items', 'p', 'a');
    await store.write('items', op('delete', { ...ent('a'), etag: current?.etag }));
    expect(await store.get('items', 'p', 'a')).toBeUndefined();
    await expect(store.write('items', op('delete', ent('a')))).resolves.toBeUndefined();
  });

  it('refuses a delete of a missing row when an etag is given', async () => {
    const store = new MemoryStore();
    await expect(store.write('items', op('delete', { ...ent('a'), etag: 'W/"1"' }))).rejects.toBeInstanceOf(ConflictError);
  });

  it('returns copies, so changing a result does not change the store', async () => {
    const store = new MemoryStore();
    await store.write('items', op('insert', ent('a', { v: 1 })));
    const got = await store.get('items', 'p', 'a');
    if (got) got.v = 99;
    expect((await store.get('items', 'p', 'a'))?.v).toBe(1);
  });
});

describe('MemoryStore transact', () => {
  it('applies every operation', async () => {
    const store = new MemoryStore();
    await store.transact('items', [op('insert', ent('a')), op('insert', ent('b')), op('upsert', ent('c'))]);
    expect((await store.query('items', 'p')).entities.map((e) => e.row)).toEqual(['a', 'b', 'c']);
  });

  it('is all or nothing: one conflict undoes the rest', async () => {
    const store = new MemoryStore();
    await store.write('items', op('insert', ent('b', { v: 1 })));
    await store.write('items', op('insert', ent('c', { v: 1 })));
    await expect(
      store.transact('items', [op('insert', ent('a')), op('upsert', ent('c', { v: 2 })), op('insert', ent('b')), op('insert', ent('d'))]),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await store.get('items', 'p', 'a')).toBeUndefined();
    expect(await store.get('items', 'p', 'd')).toBeUndefined();
    expect((await store.get('items', 'p', 'b'))?.v).toBe(1);
    expect((await store.get('items', 'p', 'c'))?.v).toBe(1);
  });

  it('refuses two operations on one row', async () => {
    const store = new MemoryStore();
    await expect(store.transact('items', [op('insert', ent('a')), op('upsert', ent('a'))])).rejects.toThrow(/one operation per row/);
    expect(await store.get('items', 'p', 'a')).toBeUndefined();
  });

  it('refuses a delete of a missing row and undoes the rest', async () => {
    const store = new MemoryStore();
    await expect(store.transact('items', [op('insert', ent('a')), op('delete', ent('gone'))])).rejects.toBeInstanceOf(ConflictError);
    expect(await store.get('items', 'p', 'a')).toBeUndefined();
  });

  it('rolls back on an etag conflict with ConflictError', async () => {
    const store = new MemoryStore();
    await store.write('items', op('insert', ent('b')));
    await expect(store.transact('items', [op('insert', ent('a')), op('delete', { ...ent('b'), etag: 'W/"stale"' })])).rejects.toBeInstanceOf(ConflictError);
    expect(await store.get('items', 'p', 'a')).toBeUndefined();
  });

  it('allows exactly 100 operations and refuses 101', async () => {
    const make = (n: number) => Array.from({ length: n }, (_, i) => op('insert', ent(`r${String(i).padStart(3, '0')}`)));
    const store = new MemoryStore();
    await store.transact('items', make(100));
    expect((await store.query('items', 'p', { limit: 1000 })).entities).toHaveLength(100);
    const other = new MemoryStore();
    await expect(other.transact('items', make(101))).rejects.toThrow(/100/);
    expect((await other.query('items', 'p')).entities).toHaveLength(0);
  });

  it('refuses operations that span partitions', async () => {
    const store = new MemoryStore();
    await expect(store.transact('items', [op('insert', ent('a', {}, 'p')), op('insert', ent('b', {}, 'q'))])).rejects.toThrow(/partition/);
    expect(await store.get('items', 'p', 'a')).toBeUndefined();
  });
});

describe('MemoryStore query', () => {
  async function seeded(count: number) {
    const store = new MemoryStore();
    await store.transact('items', Array.from({ length: count }, (_, i) => op('insert', ent(String(i + 1).padStart(4, '0'), { seq: i + 1 }))));
    return store;
  }

  it('returns rows of one partition in row order', async () => {
    const store = await seeded(3);
    await store.write('items', op('insert', ent('x', { seq: 1 }, 'other')));
    expect((await store.query('items', 'p')).entities.map((e) => e.row)).toEqual(['0001', '0002', '0003']);
  });

  it('filters by seq strictly above seqAbove', async () => {
    const store = await seeded(5);
    expect((await store.query('items', 'p', { seqAbove: 3 })).entities.map((e) => e.seq)).toEqual([4, 5]);
    expect((await store.query('items', 'p', { seqAbove: 5 })).entities).toEqual([]);
  });

  it('returns only the selected properties, without etag, and skips a property the row lacks', async () => {
    const store = new MemoryStore();
    await store.write('items', op('insert', ent('a', { name: 'x', secret: 's', seq: 4 })));
    expect((await store.query('items', 'p')).entities[0]).toHaveProperty('secret');
    expect((await store.query('items', 'p', { select: ['name', 'missing'] })).entities).toStrictEqual([{ partition: 'p', row: 'a', name: 'x' }]);
  });

  it('returns keys only for an empty select', async () => {
    const store = await seeded(2);
    expect((await store.query('items', 'p', { select: [] })).entities).toEqual([{ partition: 'p', row: '0001' }, { partition: 'p', row: '0002' }]);
  });

  it('still filters by seqAbove when seq is not selected', async () => {
    const store = await seeded(4);
    expect((await store.query('items', 'p', { seqAbove: 2, select: ['row'] })).entities).toEqual([{ partition: 'p', row: '0003' }, { partition: 'p', row: '0004' }]);
  });

  it('leaves out rows with no numeric seq when filtering by seq', async () => {
    const store = await seeded(2);
    await store.write('items', op('insert', ent('9999', { seq: 'text' })));
    expect((await store.query('items', 'p', { seqAbove: 0 })).entities).toHaveLength(2);
  });

  it('pages with a continuation token and ends without one', async () => {
    const store = await seeded(5);
    const first = await store.query('items', 'p', { limit: 2 });
    expect(first.entities.map((e) => e.seq)).toEqual([1, 2]);
    expect(first.next).toBeDefined();
    const second = await store.query('items', 'p', { limit: 2, next: first.next });
    expect(second.entities.map((e) => e.seq)).toEqual([3, 4]);
    const third = await store.query('items', 'p', { limit: 2, next: second.next });
    expect(third.entities.map((e) => e.seq)).toEqual([5]);
    expect(third.next).toBeUndefined();
  });

  it('gives no continuation when the rows exactly fill the limit', async () => {
    const store = await seeded(2);
    expect((await store.query('items', 'p', { limit: 2 })).next).toBeUndefined();
  });

  it('caps a page at 500 rows by default', async () => {
    const store = new MemoryStore();
    for (let start = 0; start < 600; start += 100) {
      await store.transact('items', Array.from({ length: 100 }, (_, i) => op('insert', ent(String(start + i).padStart(4, '0'), { seq: start + i }))));
    }
    const page = await store.query('items', 'p');
    expect(page.entities).toHaveLength(500);
    expect(page.next).toBeDefined();
    expect((await store.query('items', 'p', { next: page.next })).entities).toHaveLength(100);
  });

  it('orders rows inserted out of order by row key and pages them correctly', async () => {
    const store = new MemoryStore();
    for (const row of ['c', 'a', 'e', 'b', 'd']) await store.write('items', op('insert', ent(row, { seq: 1 })));
    const first = await store.query('items', 'p', { limit: 2 });
    expect(first.entities.map((e) => e.row)).toEqual(['a', 'b']);
    const second = await store.query('items', 'p', { limit: 2, next: first.next });
    expect(second.entities.map((e) => e.row)).toEqual(['c', 'd']);
    expect((await store.query('items', 'p', { limit: 2, next: second.next })).entities.map((e) => e.row)).toEqual(['e']);
  });

  it('returns copies from query, so changing a result does not change the store', async () => {
    const store = await seeded(1);
    const [got] = (await store.query('items', 'p')).entities;
    if (got) got.seq = 99;
    expect((await store.get('items', 'p', '0001'))?.seq).toBe(1);
  });
});
