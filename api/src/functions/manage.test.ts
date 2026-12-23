// @vitest-environment node
import { setImmediate as settle } from 'node:timers/promises';
import { HttpRequest } from '@azure/functions';
import { describe, expect, it } from 'vitest';
import { MAX_ADMIN_ACCOUNTS, type AdminAccess, type AdminAccountDetail, type AdminAccountList } from '../../../src/domain/api';
import { parseAdminEmails } from '../lib/admin';
import { findOrCreateAccount, startSession } from '../lib/auth';
import { COUNTER_ROW } from '../lib/items';
import { MemoryStore } from '../lib/memoryStore';
import type { Deps, TableName } from '../lib/ports';
import { access, account, accounts } from './manage';
import { push } from './sync';

const T0 = Date.UTC(2026, 2, 10, 12, 0, 0);

/** Pages of at most `pageSize` rows; with `gaps` every other call answers an empty page that still carries the cursor. */
class PagedStore extends MemoryStore {
  pageSize = 1000;
  gaps = false;
  private calls = 0;
  override async query(table: TableName, partition: string, options: { seqAbove?: number; limit?: number; next?: string; select?: readonly string[] } = {}) {
    this.calls += 1;
    if (this.gaps && this.calls % 2 === 1 && options.next !== undefined) return { entities: [], next: options.next };
    return super.query(table, partition, { ...options, limit: Math.min(options.limit ?? this.pageSize, this.pageSize) });
  }
}

function setup(admins = 'admin@example.com') {
  const store = new PagedStore();
  const clock = { time: T0 };
  const deps: Deps = { store, mailer: { sendCode: async () => 'sent' }, now: () => new Date(clock.time), baseUrl: 'https://shoresh.example', fetch, adminEmails: parseAdminEmails(admins) };
  return { deps, store, clock };
}

/** Records every read made through the store from now on. */
function watchReads(store: MemoryStore) {
  const queries: Array<{ table: TableName; select: readonly string[] | undefined }> = [];
  const gets: TableName[] = [];
  const query = store.query.bind(store);
  const getRow = store.get.bind(store);
  store.query = async (table, partition, options) => {
    queries.push({ table, select: options?.select });
    return query(table, partition, options);
  };
  store.get = async (table, partition, row) => {
    gets.push(table);
    return getRow(table, partition, row);
  };
  return { queries, gets };
}

async function signIn(deps: Deps, email: string) {
  const record = await findOrCreateAccount(deps, email);
  const { token } = await startSession(deps, record.accountId);
  return { accountId: record.accountId, token };
}

function get(path: string, token?: string): HttpRequest {
  return new HttpRequest({ method: 'GET', url: `https://shoresh.example/api/manage/${path}`, ...(token ? { headers: { cookie: `shoresh_session=${token}` } } : {}) });
}

async function item(deps: Deps, token: string, accountId: string, table: string, id: string, row: unknown, changedAt: string) {
  const request = new HttpRequest({ method: 'POST', url: 'https://shoresh.example/api/sync', headers: { cookie: `shoresh_session=${token}`, 'x-shoresh': '1', 'x-shoresh-account': accountId, 'content-type': 'application/json' }, body: { string: JSON.stringify({ changes: [{ table, id, changedAt, row }] }) } });
  const response = await push(deps, request);
  expect(response.status).toBe(200);
}

describe('GET manage/access', () => {
  it('answers admin true or false for any signed-in account and 401 without a session', async () => {
    const { deps } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    const other = await signIn(deps, 'other@example.com');
    expect((await access(deps, get('access', admin.token))).jsonBody).toStrictEqual({ admin: true } satisfies AdminAccess);
    expect((await access(deps, get('access', other.token))).jsonBody).toStrictEqual({ admin: false });
    expect(await access(deps, get('access'))).toMatchObject({ status: 401, jsonBody: { code: 'signed-out' } });
  });

  it('answers false for everyone when the set is empty', async () => {
    const { deps } = setup('');
    const admin = await signIn(deps, 'admin@example.com');
    expect((await access(deps, get('access', admin.token))).jsonBody).toStrictEqual({ admin: false });
  });
});

describe('GET manage/accounts', () => {
  it('answers 401 and 403 before reading anything', async () => {
    const { deps, store } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    const other = await signIn(deps, 'other@example.com');
    const reads = watchReads(store);
    // A real account id, so a handler that read first would get past its 404 and still answer 401 or 403.
    for (const [handler, path] of [[accounts, 'accounts'], [account, `account?id=${other.accountId}`]] as const) {
      expect(await handler(deps, get(path))).toMatchObject({ status: 401, jsonBody: { code: 'signed-out' } });
      expect(await handler(deps, get(path, other.token))).toMatchObject({ status: 403, jsonBody: { code: 'forbidden' } });
      expect(reads.queries, path).toStrictEqual([]);
      expect(reads.gets, path).not.toContain('items');
    }
    // The watcher does see the reads of an admin.
    await accounts(deps, get('accounts', admin.token));
    expect(reads.queries.map((query) => query.table)).toStrictEqual(['accounts', 'sessions']);
    expect(reads.gets).toContain('items');
  });

  it('asks only for accountId and endsAt on every page of the session scan', async () => {
    const { deps, store } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    for (let i = 0; i < 4; i += 1) await startSession(deps, admin.accountId);
    store.pageSize = 2;
    const { queries } = watchReads(store);
    expect((await accounts(deps, get('accounts', admin.token))).status).toBe(200);
    const selects = queries.filter((query) => query.table === 'sessions').map((query) => query.select);
    expect(selects).toStrictEqual([['accountId', 'endsAt'], ['accountId', 'endsAt'], ['accountId', 'endsAt']]);
  });

  it('reads the item counters several at a time, but never more than 20 at once', async () => {
    const { deps, store } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    for (let i = 0; i < 44; i += 1) {
      await store.write('accounts', { kind: 'insert', entity: { partition: 'account', row: `a${i}`, email: `u${i}@example.com` } });
      await store.write('items', { kind: 'insert', entity: { partition: `a${i}`, row: COUNTER_ROW, live: i } });
    }
    const getRow = store.get.bind(store);
    let held: Array<() => void> = [];
    let inFlight = 0;
    let peak = 0;
    let reads = 0;
    store.get = async (table, partition, row) => {
      if (table !== 'items' || row !== COUNTER_ROW) return getRow(table, partition, row);
      reads += 1;
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise<void>((resolve) => held.push(resolve));
      inFlight -= 1;
      return getRow(table, partition, row);
    };
    let done = false;
    const answer = accounts(deps, get('accounts', admin.token)).finally(() => { done = true; });
    while (!done) {
      // The store answers in microtasks, so after this turn the handler has started every read it will start before one is let go.
      await settle();
      const release = held;
      held = [];
      for (const resolve of release) resolve();
    }
    const body = (await answer).jsonBody as AdminAccountList;
    expect(reads).toBe(45);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(20);
    expect(body.accounts).toHaveLength(45);
    expect(body.accounts.find((entry) => entry.accountId === 'a43')?.items).toBe(43);
  });

  it('lists every account with items, sessions, joined and last active', async () => {
    const { deps, store, clock } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    const other = await signIn(deps, 'other@example.com');
    await item(deps, other.token, other.accountId, 'words', 'w1', { id: 'w1' }, '2026-03-01T00:00:00Z');
    await item(deps, other.token, other.accountId, 'words', 'w2', { id: 'w2' }, '2026-03-01T00:00:00Z');
    await store.write('accounts', { kind: 'insert', entity: { partition: 'account', row: 'no-email', createdAt: 'x' } });
    await store.write('accounts', { kind: 'insert', entity: { partition: 'account', row: 'odd', email: 'odd@example.com', createdAt: 'not a date', lastActiveOn: 'yesterday' } });
    await startSession(deps, other.accountId);
    clock.time += 1000;
    const body = (await accounts(deps, get('accounts', admin.token))).jsonBody as AdminAccountList;
    expect(body.truncated).toBe(false);
    expect(body.generatedAt).toBe(new Date(clock.time).toISOString());
    const byEmail = new Map(body.accounts.map((entry) => [entry.email, entry]));
    expect(byEmail.size).toBe(3);
    expect(byEmail.has('no-email')).toBe(false);
    expect(byEmail.get('other@example.com')).toStrictEqual({ accountId: other.accountId, email: 'other@example.com', joinedAt: new Date(T0).toISOString(), lastActiveOn: '2026-03-10', items: 2, sessions: 2, deleting: false });
    expect(byEmail.get('admin@example.com')).toMatchObject({ items: 0, sessions: 1 });
    expect(byEmail.get('odd@example.com')).toMatchObject({ joinedAt: null, lastActiveOn: null });
  });

  it('reads every page even when pages are short or empty', async () => {
    const { deps, store } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    for (let i = 0; i < 7; i += 1) await store.write('accounts', { kind: 'insert', entity: { partition: 'account', row: `a${i}`, email: `u${i}@example.com`, createdAt: new Date(T0).toISOString() } });
    store.pageSize = 2;
    store.gaps = true;
    const body = (await accounts(deps, get('accounts', admin.token))).jsonBody as AdminAccountList;
    expect(body.accounts).toHaveLength(8);
    expect(body.truncated).toBe(false);
  });

  it('stops at MAX_ADMIN_ACCOUNTS and says so; exactly the maximum is not truncated', async () => {
    const { deps, store } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    for (let i = 0; i < MAX_ADMIN_ACCOUNTS - 2; i += 1) await store.write('accounts', { kind: 'insert', entity: { partition: 'account', row: `b${String(i).padStart(5, '0')}`, email: `u${i}@example.com` } });
    const exact = (await accounts(deps, get('accounts', admin.token))).jsonBody as AdminAccountList;
    expect(exact.accounts).toHaveLength(MAX_ADMIN_ACCOUNTS - 1);
    await store.write('accounts', { kind: 'insert', entity: { partition: 'account', row: 'c1', email: 'c1@example.com' } });
    const full = (await accounts(deps, get('accounts', admin.token))).jsonBody as AdminAccountList;
    expect(full.accounts).toHaveLength(MAX_ADMIN_ACCOUNTS);
    expect(full.truncated).toBe(false);
    await store.write('accounts', { kind: 'insert', entity: { partition: 'account', row: 'c2', email: 'c2@example.com' } });
    const over = (await accounts(deps, get('accounts', admin.token))).jsonBody as AdminAccountList;
    expect(over.accounts).toHaveLength(MAX_ADMIN_ACCOUNTS);
    expect(over.truncated).toBe(true);
  });

  it('does not count an expired session, nor one that ends exactly now', async () => {
    const { deps, store, clock } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    const id = admin.accountId;
    await store.write('sessions', { kind: 'insert', entity: { partition: 'session', row: 'past', accountId: id, endsAt: T0 - 1 } });
    await store.write('sessions', { kind: 'insert', entity: { partition: 'session', row: 'now', accountId: id, endsAt: T0 } });
    await store.write('sessions', { kind: 'insert', entity: { partition: 'session', row: 'next', accountId: id, endsAt: T0 + 1 } });
    const body = (await accounts(deps, get('accounts', admin.token))).jsonBody as AdminAccountList;
    expect(clock.time).toBe(T0);
    expect(body.accounts[0]?.sessions).toBe(2);
  });

  it('caps the session scan at 20 pages and marks the answer truncated, but not at exactly 20 pages', async () => {
    const { deps, store } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    store.pageSize = 2;
    let from = 0;
    const add = async (n: number) => {
      for (let i = from; i < from + n; i += 1) await store.write('sessions', { kind: 'insert', entity: { partition: 'session', row: `z${String(i).padStart(3, '0')}`, accountId: admin.accountId, endsAt: T0 + 1000 } });
      from += n;
    };
    await add(39);
    const exact = (await accounts(deps, get('accounts', admin.token))).jsonBody as AdminAccountList;
    expect(exact.accounts[0]?.sessions).toBe(40);
    expect(exact.truncated).toBe(false);
    await add(41);
    const over = (await accounts(deps, get('accounts', admin.token))).jsonBody as AdminAccountList;
    expect(over.truncated).toBe(true);
    expect(over.accounts[0]?.sessions).toBeLessThan(80);
  });
});

describe('GET manage/account', () => {
  it('answers 401, 403 and 400 for a missing, blank or too long id', async () => {
    const { deps } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    const other = await signIn(deps, 'other@example.com');
    expect(await account(deps, get('account?id=x'))).toMatchObject({ status: 401 });
    expect(await account(deps, get('account?id=x', other.token))).toMatchObject({ status: 403 });
    for (const path of ['account', 'account?id=', 'account?id=%20%20', `account?id=${'a'.repeat(101)}`]) {
      expect(await account(deps, get(path, admin.token))).toMatchObject({ status: 400, jsonBody: { code: 'bad-request' } });
    }
    expect((await account(deps, get(`account?id=${'a'.repeat(100)}`, admin.token))).status).toBe(404);
  });

  it('answers 404 for an unknown account and for a row without an email', async () => {
    const { deps, store } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    await store.write('accounts', { kind: 'insert', entity: { partition: 'account', row: 'bare' } });
    expect(await account(deps, get('account?id=nobody', admin.token))).toMatchObject({ status: 404, jsonBody: { code: 'not-found' } });
    expect(await account(deps, get('account?id=bare', admin.token))).toMatchObject({ status: 404 });
  });

  it('counts live rows by table, leaves deleted rows and the counter out, and reports the newest change including deletions', async () => {
    const { deps, store } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    const learner = await signIn(deps, 'learner@example.com');
    await item(deps, learner.token, learner.accountId, 'words', 'w1', { id: 'w1' }, '2026-03-01T00:00:00Z');
    await item(deps, learner.token, learner.accountId, 'words', 'w2', { id: 'w2' }, '2026-03-02T00:00:00Z');
    await item(deps, learner.token, learner.accountId, 'stories', 's1', { id: 's1' }, '2026-03-03T00:00:00Z');
    await item(deps, learner.token, learner.accountId, 'reviews', 'r1', { id: 'r1' }, '2026-03-04T00:00:00Z');
    await item(deps, learner.token, learner.accountId, 'words', 'w2', null, '2026-03-05T00:00:00Z');
    store.pageSize = 2;
    store.gaps = true;
    const response = await account(deps, get(`account?id=${learner.accountId}`, admin.token));
    expect(response.status).toBe(200);
    const body = response.jsonBody as AdminAccountDetail;
    expect(body.counts).toStrictEqual({ learners: 0, words: 1, reviews: 1, stories: 1 });
    expect(body.items).toBe(3);
    expect(body.lastChangeAt).toBe('2026-03-05T00:00:00.000Z');
    expect(body).toMatchObject({ email: 'learner@example.com', accountId: learner.accountId, sessions: 1, deleting: false, generatedAt: new Date(T0).toISOString() });
  });

  it('answers null lastChangeAt and zero counts for an account with no rows', async () => {
    const { deps } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    const body = (await account(deps, get(`account?id=${admin.accountId}`, admin.token))).jsonBody as AdminAccountDetail;
    expect(body.counts).toStrictEqual({ learners: 0, words: 0, reviews: 0, stories: 0 });
    expect(body.lastChangeAt).toBeNull();
    expect(body.items).toBe(0);
  });

  it('reads items with select so row contents never leave storage', async () => {
    const { deps, store } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    const asked: Array<readonly string[] | undefined> = [];
    const original = store.query.bind(store);
    store.query = async (table, partition, options) => {
      if (table === 'items') asked.push(options?.select);
      return original(table, partition, options);
    };
    await account(deps, get(`account?id=${admin.accountId}`, admin.token));
    expect(asked).toStrictEqual([['deleted', 'changedAt']]);
  });

  it('asks only for accountId and endsAt on every page of its session scan', async () => {
    const { deps, store } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    for (let i = 0; i < 4; i += 1) await startSession(deps, admin.accountId);
    store.pageSize = 2;
    const { queries } = watchReads(store);
    expect((await account(deps, get(`account?id=${admin.accountId}`, admin.token))).status).toBe(200);
    const selects = queries.filter((query) => query.table === 'sessions').map((query) => query.select);
    expect(selects).toStrictEqual([['accountId', 'endsAt'], ['accountId', 'endsAt'], ['accountId', 'endsAt']]);
  });
});

describe('what the answers hold', () => {
  it('no answer holds a word, story, learner name, session token or token hash', async () => {
    const { deps } = setup();
    const admin = await signIn(deps, 'admin@example.com');
    const learner = await signIn(deps, 'learner@example.com');
    await item(deps, learner.token, learner.accountId, 'words', 'w1', { id: 'w1', text: 'MARKER-WORD-QQ' }, '2026-03-01T00:00:00Z');
    await item(deps, learner.token, learner.accountId, 'stories', 's1', { id: 's1', title: 'MARKER-STORY-QQ' }, '2026-03-01T00:00:00Z');
    await item(deps, learner.token, learner.accountId, 'learners', 'l1', { id: 'l1', name: 'MARKER-LEARNER-QQ' }, '2026-03-01T00:00:00Z');
    const { hashKey } = await import('../lib/limits');
    const answers = [
      await access(deps, get('access', admin.token)),
      await accounts(deps, get('accounts', admin.token)),
      await account(deps, get(`account?id=${learner.accountId}`, admin.token)),
    ].map((response) => JSON.stringify(response));
    for (const text of answers) {
      expect(text).not.toContain('MARKER');
      expect(text).not.toContain(learner.token);
      expect(text).not.toContain(hashKey(learner.token));
    }
    expect(answers[2]).toContain('"words":1');
  });
});
