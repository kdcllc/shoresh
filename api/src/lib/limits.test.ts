// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashKey, MAX_LIMIT_ATTEMPTS, MAX_PAUSE_MS, pauses, take } from './limits';
import { MemoryStore } from './memoryStore';
import { ConflictError, type Deps, type TableStore } from './ports';

function makeDeps(store: TableStore = new MemoryStore()) {
  const clock = { time: Date.UTC(2026, 0, 1) };
  const deps: Deps = { store, mailer: { sendCode: async () => 'sent' }, now: () => new Date(clock.time), baseUrl: 'https://shoresh.example', fetch };
  return { deps, clock };
}

const waits = vi.fn(async (ms: number) => { void ms; });

describe('take', () => {
  beforeEach(() => {
    waits.mockClear();
    pauses.wait = waits;
  });

  it('allows max uses, refuses the next with the time left, and opens after the window', async () => {
    const { deps, clock } = makeDeps();
    for (let i = 0; i < 3; i += 1) expect(await take(deps, 'k', 3, 900)).toEqual({ ok: true });
    clock.time += 100_000;
    expect(await take(deps, 'k', 3, 900)).toEqual({ ok: false, retryAfterSeconds: 800 });
    clock.time += 799_999;
    expect(await take(deps, 'k', 3, 900)).toMatchObject({ ok: false, retryAfterSeconds: 1 });
    clock.time += 1;
    expect(await take(deps, 'k', 3, 900)).toEqual({ ok: true });
    expect(await take(deps, 'k', 3, 900)).toEqual({ ok: true });
    expect(await take(deps, 'k', 3, 900)).toEqual({ ok: true });
    expect(await take(deps, 'k', 3, 900)).toMatchObject({ ok: false });
  });

  it('counts keys separately and does not count a refused call', async () => {
    const { deps } = makeDeps();
    expect(await take(deps, 'a', 1, 60)).toEqual({ ok: true });
    expect(await take(deps, 'b', 1, 60)).toEqual({ ok: true });
    expect(await take(deps, 'a', 1, 60)).toMatchObject({ ok: false });
    const row = await deps.store.get('limits', 'limit', hashKey('a'));
    expect(row?.count).toBe(1);
  });

  it('stores only the SHA-256 hash of the key', async () => {
    const { deps } = makeDeps();
    await take(deps, 'email:someone@example.test', 3, 60);
    const rows = await deps.store.query('limits', 'limit');
    expect(JSON.stringify(rows)).not.toContain('someone');
    expect(rows.entities[0]?.row).toBe(hashKey('email:someone@example.test'));
    expect(hashKey('x')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('never lets parallel calls exceed the maximum', async () => {
    const { deps } = makeDeps();
    const results = await Promise.all(Array.from({ length: 12 }, () => take(deps, 'p', 5, 60)));
    expect(results.filter((r) => r.ok).length).toBeLessThanOrEqual(5);
    const row = await deps.store.get('limits', 'limit', hashKey('p'));
    expect(row?.count).toBeLessThanOrEqual(5);
  });

  it('refuses when contention persists and rethrows other errors', async () => {
    const base = new MemoryStore();
    let writes = 0;
    const contended: TableStore = {
      get: (t, p, r) => base.get(t, p, r),
      query: (t, p, o) => base.query(t, p, o),
      transact: (t, ops) => base.transact(t, ops),
      write: async () => {
        writes += 1;
        throw new ConflictError('busy');
      },
    };
    const { deps } = makeDeps(contended);
    expect(await take(deps, 'c', 5, 60)).toEqual({ ok: false, retryAfterSeconds: 1 });
    expect(writes).toBe(MAX_LIMIT_ATTEMPTS);
    // a pause between retries (none after the last), random, at most 50 ms and growing a little
    expect(waits).toHaveBeenCalledTimes(MAX_LIMIT_ATTEMPTS - 1);
    waits.mock.calls.forEach(([ms], index) => {
      expect(ms).toBeGreaterThanOrEqual(0);
      expect(ms).toBeLessThanOrEqual(Math.min(MAX_PAUSE_MS, 10 * (index + 1)));
    });
    expect(MAX_PAUSE_MS).toBe(50);

    const broken: TableStore = { ...contended, write: async () => { throw new TypeError('boom'); } };
    await expect(take(makeDeps(broken).deps, 'c', 5, 60)).rejects.toThrow('boom');
  });
});
