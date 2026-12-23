// @vitest-environment node
import { HttpRequest } from '@azure/functions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkCode, CODE_MAX_ATTEMPTS, CODE_TTL_MS, dropCode, emailKey, findOrCreateAccount, issueCode, requireAccount, SESSION_TTL_SECONDS, startSession } from './auth';
import { hashKey } from './limits';
import { MemoryStore } from './memoryStore';
import type { Deps, TableName, WriteOp } from './ports';

const randomIntMock = vi.hoisted(() => ({ next: undefined as number | undefined }));
vi.mock('node:crypto', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:crypto')>();
  return { ...original, randomInt: (...args: Parameters<typeof original.randomInt>) => (randomIntMock.next !== undefined ? randomIntMock.next : (original.randomInt as (...a: unknown[]) => number)(...args)) };
});

function makeDeps() {
  const clock = { time: Date.UTC(2026, 0, 1) };
  const store = new MemoryStore();
  const deps: Deps = { store, mailer: { sendCode: async () => 'sent' }, now: () => new Date(clock.time), baseUrl: 'https://shoresh.example', fetch };
  return { deps, clock, store };
}

function withCookie(token: string): HttpRequest {
  return new HttpRequest({ method: 'GET', url: 'https://shoresh.example/api/auth/me', headers: { cookie: `shoresh_session=${token}` } });
}

describe('codes', () => {
  afterEach(() => {
    randomIntMock.next = undefined;
  });

  it('keeps leading zeros and stores only a salted hash', async () => {
    const { deps, store } = makeDeps();
    randomIntMock.next = 42;
    const code = await issueCode(deps, 'a@b.test');
    expect(code).toBe('000042');
    const row = await store.get('codes', 'code', emailKey('a@b.test'));
    expect(Object.values(row ?? {})).not.toContain(code);
    expect(row).toMatchObject({ attempts: 0, expiresAt: deps.now().getTime() + CODE_TTL_MS });
    expect(row?.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(row?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await checkCode(deps, 'a@b.test', '000042')).toBe('ok');
  });

  it('salts the hash: the same code issued twice stores two different hashes, neither a plain hash of the code', async () => {
    const { deps, store } = makeDeps();
    randomIntMock.next = 7;
    const hashes: unknown[] = [];
    for (let i = 0; i < 2; i += 1) {
      expect(await issueCode(deps, 'a@b.test')).toBe('000007');
      hashes.push((await store.get('codes', 'code', emailKey('a@b.test')))?.hash);
    }
    expect(hashes[0]).not.toBe(hashes[1]);
    for (const hash of hashes) {
      expect(hash).not.toBe(hashKey('000007'));
      expect(hash).not.toBe(hashKey('7'));
    }
  });

  it('dropCode removes the row of that code only', async () => {
    const { deps, store } = makeDeps();
    randomIntMock.next = 1;
    const old = await issueCode(deps, 'a@b.test');
    randomIntMock.next = 2;
    const newer = await issueCode(deps, 'a@b.test');
    await dropCode(deps, 'a@b.test', old);
    expect(await store.get('codes', 'code', emailKey('a@b.test'))).toBeDefined();
    await dropCode(deps, 'a@b.test', newer);
    expect(await store.get('codes', 'code', emailKey('a@b.test'))).toBeUndefined();
    await expect(dropCode(deps, 'a@b.test', newer)).resolves.toBeUndefined();
  });

  it('works once: the row is deleted and the same code then fails', async () => {
    const { deps, store } = makeDeps();
    const code = await issueCode(deps, 'a@b.test');
    expect(await checkCode(deps, 'a@b.test', code)).toBe('ok');
    expect(await store.get('codes', 'code', emailKey('a@b.test'))).toBeUndefined();
    expect(await checkCode(deps, 'a@b.test', code)).toBe('expired');
  });

  it('lets only one of two parallel right codes win', async () => {
    const { deps } = makeDeps();
    const code = await issueCode(deps, 'a@b.test');
    const results = await Promise.all([checkCode(deps, 'a@b.test', code), checkCode(deps, 'a@b.test', code), checkCode(deps, 'a@b.test', code)]);
    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
  });

  it('uses a right code once even when both callers reach the delete together', async () => {
    const { deps, store } = makeDeps();
    const code = await issueCode(deps, 'a@b.test');
    let waiting = 0;
    let release: () => void = () => {};
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    const gated = {
      get: store.get.bind(store),
      query: store.query.bind(store),
      transact: store.transact.bind(store),
      write: async (table: Parameters<typeof store.write>[0], op: Parameters<typeof store.write>[1]) => {
        if (table === 'codes' && op.kind === 'delete') {
          waiting += 1;
          if (waiting >= 2) release();
          await barrier;
        }
        return store.write(table, op);
      },
    };
    const racing: Deps = { ...deps, store: gated };
    const results = await Promise.all([checkCode(racing, 'a@b.test', code), checkCode(racing, 'a@b.test', code)]);
    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
  });

  it('expires after 10 minutes, exactly, and removes the row', async () => {
    const { deps, clock, store } = makeDeps();
    const code = await issueCode(deps, 'a@b.test');
    clock.time += CODE_TTL_MS - 1;
    expect(await checkCode(deps, 'a@b.test', 'nope00')).toBe('wrong');
    clock.time += 1;
    expect(await checkCode(deps, 'a@b.test', code)).toBe('expired');
    expect(await store.get('codes', 'code', emailKey('a@b.test'))).toBeUndefined();
  });

  it('allows 5 attempts, counts them before comparing, then refuses even the right code', async () => {
    const { deps, store } = makeDeps();
    const code = await issueCode(deps, 'a@b.test');
    for (let i = 0; i < CODE_MAX_ATTEMPTS; i += 1) expect(await checkCode(deps, 'a@b.test', '12345x')).toBe('wrong');
    expect((await store.get('codes', 'code', emailKey('a@b.test')))?.attempts).toBe(CODE_MAX_ATTEMPTS);
    expect(await checkCode(deps, 'a@b.test', code)).toBe('expired');
  });

  it('counts parallel wrong guesses at most 5 times', async () => {
    const { deps, store } = makeDeps();
    const code = await issueCode(deps, 'a@b.test');
    const results = await Promise.all(Array.from({ length: 10 }, () => checkCode(deps, 'a@b.test', 'wrong!')));
    expect(results.filter((r) => r === 'wrong').length).toBeLessThanOrEqual(CODE_MAX_ATTEMPTS);
    expect((await store.get('codes', 'code', emailKey('a@b.test')))?.attempts).toBeLessThanOrEqual(CODE_MAX_ATTEMPTS);
    expect(await checkCode(deps, 'a@b.test', code)).toBe('expired');
  });

  it('a newer code replaces the older one', async () => {
    const { deps } = makeDeps();
    const first = await issueCode(deps, 'a@b.test');
    let second = first;
    while (second === first) second = await issueCode(deps, 'a@b.test');
    expect(await checkCode(deps, 'a@b.test', first)).toBe('wrong');
    expect(await checkCode(deps, 'a@b.test', second)).toBe('ok');
  });

  it('reports a missing code as expired and the email key as a hash', async () => {
    const { deps } = makeDeps();
    expect(await checkCode(deps, 'nobody@b.test', '000000')).toBe('expired');
    expect(emailKey('a@b.test')).toMatch(/^[0-9a-f]{64}$/);
    expect(emailKey('a@b.test')).not.toContain('a@b');
  });
});

describe('accounts', () => {
  it('creates one account per email even when sign-ins run in parallel', async () => {
    const { deps, store } = makeDeps();
    const records = await Promise.all(Array.from({ length: 8 }, () => findOrCreateAccount(deps, 'a@b.test')));
    expect(new Set(records.map((r) => r.accountId)).size).toBe(1);
    expect((await store.query('accounts', 'account')).entities).toHaveLength(1);
    expect((await findOrCreateAccount(deps, 'a@b.test')).accountId).toBe(records[0]?.accountId);
    expect((await findOrCreateAccount(deps, 'c@d.test')).accountId).not.toBe(records[0]?.accountId);
  });

  it('keeps the email-to-account link in its own row, hashed', async () => {
    const { deps, store } = makeDeps();
    const record = await findOrCreateAccount(deps, 'a@b.test');
    const link = await store.get('accounts', 'email', emailKey('a@b.test'));
    expect(link?.accountId).toBe(record.accountId);
    expect(JSON.stringify(link)).not.toContain('a@b.test');
  });

  it('treats an account that is gone or being deleted as a first sign-in and repoints the email row', async () => {
    const { deps, store } = makeDeps();
    const first = await findOrCreateAccount(deps, 'a@b.test');
    const row = await store.get('accounts', 'account', first.accountId);
    await store.write('accounts', { kind: 'replace', entity: { ...row!, deleting: true } });
    const second = await findOrCreateAccount(deps, 'a@b.test');
    expect(second.accountId).not.toBe(first.accountId);
    expect((await store.get('accounts', 'email', emailKey('a@b.test')))?.accountId).toBe(second.accountId);
    await store.write('accounts', { kind: 'delete', entity: { partition: 'account', row: second.accountId } });
    const third = await findOrCreateAccount(deps, 'a@b.test');
    expect(third.accountId).not.toBe(second.accountId);
    expect((await store.get('accounts', 'email', emailKey('a@b.test')))?.accountId).toBe(third.accountId);
  });
});

describe('sessions', () => {
  it('stores only the hash of a 32-byte token', async () => {
    const { deps, store } = makeDeps();
    const account = await findOrCreateAccount(deps, 'a@b.test');
    const { token } = await startSession(deps, account.accountId);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const rows = (await store.query('sessions', 'session')).entities;
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('lasts 30 days from sign-in and is not extended by use', async () => {
    const { deps, clock } = makeDeps();
    const account = await findOrCreateAccount(deps, 'a@b.test');
    const { token, endsAt } = await startSession(deps, account.accountId);
    expect(endsAt.getTime() - clock.time).toBe(SESSION_TTL_SECONDS * 1000);
    clock.time += SESSION_TTL_SECONDS * 1000 - 1;
    const result = await requireAccount(deps, withCookie(token));
    expect(result).toMatchObject({ ok: true, value: { account: { accountId: account.accountId, email: 'a@b.test' } } });
    expect(result.ok && result.value.sessionEndsAt.getTime()).toBe(endsAt.getTime());
    clock.time += 1;
    const expired = await requireAccount(deps, withCookie(token));
    expect(expired).toMatchObject({ ok: false, response: { status: 401, jsonBody: { code: 'signed-out' } } });
  });

  it('deletes an expired session row when it sees it', async () => {
    const { deps, clock, store } = makeDeps();
    const account = await findOrCreateAccount(deps, 'a@b.test');
    const { token } = await startSession(deps, account.accountId);
    clock.time += SESSION_TTL_SECONDS * 1000;
    await requireAccount(deps, withCookie(token));
    expect((await store.query('sessions', 'session')).entities).toHaveLength(0);
  });

  it('answers 401 for a missing, unknown or empty cookie', async () => {
    const { deps } = makeDeps();
    const none = new HttpRequest({ method: 'GET', url: 'https://shoresh.example/api/auth/me' });
    for (const request of [none, withCookie('unknown'), withCookie('')]) {
      expect(await requireAccount(deps, request)).toMatchObject({ ok: false, response: { status: 401 } });
    }
  });

  it('answers 401 when the account is gone, and for a deleting account unless allowed', async () => {
    const { deps, store } = makeDeps();
    const account = await findOrCreateAccount(deps, 'a@b.test');
    const { token } = await startSession(deps, account.accountId);
    const row = await store.get('accounts', 'account', account.accountId);
    await store.write('accounts', { kind: 'replace', entity: { ...row!, deleting: true } });
    expect(await requireAccount(deps, withCookie(token))).toMatchObject({ ok: false, response: { status: 401 } });
    expect(await requireAccount(deps, withCookie(token), { allowDeleting: true })).toMatchObject({ ok: true, value: { account: { deleting: true } } });
    await store.write('accounts', { kind: 'delete', entity: { partition: 'account', row: account.accountId } });
    expect(await requireAccount(deps, withCookie(token), { allowDeleting: true })).toMatchObject({ ok: false });
  });
});

describe('last active day', () => {
  const DAY = 24 * 60 * 60 * 1000;
  class CountingStore extends MemoryStore {
    accountWrites = 0;
    /** Runs before the next write to an account row. */
    beforeAccountWrite: (() => Promise<void>) | undefined;
    failWrites = false;
    override async write(table: TableName, op: WriteOp): Promise<void> {
      if (table === 'accounts' && op.entity.partition === 'account') {
        const hook = this.beforeAccountWrite;
        this.beforeAccountWrite = undefined;
        await hook?.();
        this.accountWrites += 1;
        if (this.failWrites) throw new Error('storage down');
      }
      return super.write(table, op);
    }
  }
  function setup() {
    const clock = { time: Date.UTC(2026, 0, 1, 23, 59, 0) };
    const store = new CountingStore();
    const deps: Deps = { store, mailer: { sendCode: async () => 'sent' }, now: () => new Date(clock.time), baseUrl: 'https://shoresh.example', fetch };
    return { deps, clock, store };
  }

  it('sets lastActiveOn on a new account', async () => {
    const { deps, store } = setup();
    const account = await findOrCreateAccount(deps, 'a@example.com');
    expect((await store.get('accounts', 'account', account.accountId))?.lastActiveOn).toBe('2026-01-01');
  });

  it('writes once a day: the first request of a UTC day writes, the second does not, the next day does, keeping the other properties', async () => {
    const { deps, clock, store } = setup();
    const account = await findOrCreateAccount(deps, 'a@example.com');
    const { token } = await startSession(deps, account.accountId);
    const before = await store.get('accounts', 'account', account.accountId);
    await store.write('accounts', { kind: 'replace', entity: { partition: 'account', row: account.accountId, email: before!.email, createdAt: before!.createdAt, lastActiveOn: '2025-12-31' } });
    store.accountWrites = 0;
    expect(await requireAccount(deps, withCookie(token))).toMatchObject({ ok: true });
    expect(store.accountWrites).toBe(1);
    const row = await store.get('accounts', 'account', account.accountId);
    expect(row).toMatchObject({ lastActiveOn: '2026-01-01', email: 'a@example.com', createdAt: before!.createdAt });
    await requireAccount(deps, withCookie(token));
    expect(store.accountWrites).toBe(1);
    clock.time += 60_000;
    await requireAccount(deps, withCookie(token));
    expect(store.accountWrites).toBe(2);
    expect((await store.get('accounts', 'account', account.accountId))?.lastActiveOn).toBe('2026-01-02');
    clock.time += DAY;
    await requireAccount(deps, withCookie(token));
    expect((await store.get('accounts', 'account', account.accountId))?.lastActiveOn).toBe('2026-01-03');
  });

  it('writes for an account row that has no lastActiveOn yet', async () => {
    const { deps, store } = setup();
    const account = await findOrCreateAccount(deps, 'a@example.com');
    const { token } = await startSession(deps, account.accountId);
    await store.write('accounts', { kind: 'replace', entity: { partition: 'account', row: account.accountId, email: 'a@example.com', createdAt: '2025-01-01T00:00:00.000Z' } });
    await requireAccount(deps, withCookie(token));
    expect((await store.get('accounts', 'account', account.accountId))?.lastActiveOn).toBe('2026-01-01');
  });

  it('does not fail the request when the write fails', async () => {
    const { deps, clock, store } = setup();
    const account = await findOrCreateAccount(deps, 'a@example.com');
    const { token } = await startSession(deps, account.accountId);
    clock.time += DAY;
    store.accountWrites = 0;
    store.failWrites = true;
    expect(await requireAccount(deps, withCookie(token))).toMatchObject({ ok: true, value: { account: { accountId: account.accountId } } });
    expect(store.accountWrites).toBe(1);
  });

  it('does not fail the request when the write conflicts', async () => {
    const { deps, clock, store } = setup();
    const account = await findOrCreateAccount(deps, 'a@example.com');
    const { token } = await startSession(deps, account.accountId);
    clock.time += DAY;
    store.beforeAccountWrite = async () => {
      const row = await store.get('accounts', 'account', account.accountId);
      await MemoryStore.prototype.write.call(store, 'accounts', { kind: 'replace', entity: { ...row!, note: 'changed' } });
    };
    expect(await requireAccount(deps, withCookie(token))).toMatchObject({ ok: true });
    expect((await store.get('accounts', 'account', account.accountId))?.lastActiveOn).toBe('2026-01-01');
  });

  it('never clears deleting when deleteAccount marks the row between the read and the write', async () => {
    const { deps, clock, store } = setup();
    const account = await findOrCreateAccount(deps, 'a@example.com');
    const { token } = await startSession(deps, account.accountId);
    clock.time += DAY;
    store.beforeAccountWrite = async () => {
      const row = await store.get('accounts', 'account', account.accountId);
      await MemoryStore.prototype.write.call(store, 'accounts', { kind: 'replace', entity: { ...row!, deleting: true } });
    };
    expect(await requireAccount(deps, withCookie(token))).toMatchObject({ ok: true });
    expect(await store.get('accounts', 'account', account.accountId)).toMatchObject({ deleting: true, lastActiveOn: '2026-01-01' });
  });

  it('never revives an account that is removed between the read and the write', async () => {
    const { deps, clock, store } = setup();
    const account = await findOrCreateAccount(deps, 'a@example.com');
    const { token } = await startSession(deps, account.accountId);
    clock.time += DAY;
    store.beforeAccountWrite = async () => {
      await MemoryStore.prototype.write.call(store, 'accounts', { kind: 'delete', entity: { partition: 'account', row: account.accountId } });
    };
    expect(await requireAccount(deps, withCookie(token))).toMatchObject({ ok: true });
    expect(await store.get('accounts', 'account', account.accountId)).toBeUndefined();
  });

  it('writes nothing for an account being deleted, even on a new day', async () => {
    const { deps, clock, store } = setup();
    const account = await findOrCreateAccount(deps, 'a@example.com');
    const { token } = await startSession(deps, account.accountId);
    const row = await store.get('accounts', 'account', account.accountId);
    await store.write('accounts', { kind: 'replace', entity: { ...row!, deleting: true } });
    store.accountWrites = 0;
    clock.time += DAY;
    expect(await requireAccount(deps, withCookie(token), { allowDeleting: true })).toMatchObject({ ok: true });
    expect(store.accountWrites).toBe(0);
  });
});
