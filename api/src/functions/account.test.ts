// @vitest-environment node
import { HttpRequest } from '@azure/functions';
import { describe, expect, it } from 'vitest';
import type { PullPage, SyncChange } from '../../../src/domain/api';
import { emailKey, findOrCreateAccount, startSession } from '../lib/auth';
import { MemoryStore } from '../lib/memoryStore';
import type { Deps, TableName, WriteOp } from '../lib/ports';
import { deleteAccount, DELETE_BUDGET_MS } from './account';
import { pull, push } from './sync';

const ORIGIN = 'https://shoresh.example';
const T0 = Date.UTC(2026, 0, 1);

class SlowStore extends MemoryStore {
  /** Moves the clock on every items query, to run into the time budget. */
  onItemsQuery: (() => void) | undefined;
  override async query(table: TableName, partition: string, options: { seqAbove?: number; limit?: number; next?: string } = {}) {
    if (table === 'items') this.onItemsQuery?.();
    return super.query(table, partition, options);
  }
}

class GatedStore extends MemoryStore {
  /** Holds the next items transaction until `release` is called; `reached` resolves when it arrives. */
  gate: { reached: Promise<void>; release: () => void } | undefined;
  hold(): { reached: Promise<void>; release: () => void } {
    let release = () => {};
    let arrive = () => {};
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const reached = new Promise<void>((resolve) => { arrive = resolve; });
    this.gate = { reached, release };
    this.pause = async () => { arrive(); await waiting; };
    return this.gate;
  }
  private pause: (() => Promise<void>) | undefined;
  override async transact(table: TableName, ops: WriteOp[]): Promise<void> {
    const pause = this.pause;
    if (table === 'items' && pause && ops.some((op) => op.kind !== 'delete')) {
      this.pause = undefined;
      await pause();
    }
    return super.transact(table, ops);
  }
}

function makeDeps(store: MemoryStore = new MemoryStore()) {
  const clock = { time: T0 };
  const deps: Deps = { store, mailer: { sendCode: async () => 'sent' }, now: () => new Date(clock.time), baseUrl: ORIGIN, fetch };
  return { deps, clock };
}

async function signIn(deps: Deps, email: string) {
  const account = await findOrCreateAccount(deps, email);
  const session = await startSession(deps, account.accountId);
  return { accountId: account.accountId, email, cookie: `shoresh_session=${session.token}` };
}

type Who = { accountId?: string; cookie?: string };

function post(path: string, who: Who, body?: unknown): HttpRequest {
  const headers: Record<string, string> = { 'x-shoresh': '1' };
  if (who.cookie) headers.cookie = who.cookie;
  if (who.accountId) headers['x-shoresh-account'] = who.accountId;
  return new HttpRequest({ method: 'POST', url: `${ORIGIN}/api/${path}`, headers, ...(body !== undefined ? { body: { string: JSON.stringify(body) } } : {}) });
}

function getSync(who: Who): HttpRequest {
  const headers: Record<string, string> = {};
  if (who.cookie) headers.cookie = who.cookie;
  if (who.accountId) headers['x-shoresh-account'] = who.accountId;
  return new HttpRequest({ method: 'GET', url: `${ORIGIN}/api/sync?since=0`, headers });
}

function rows(count: number): SyncChange[] {
  return Array.from({ length: count }, (_, index) => ({ table: 'words', id: `w${index}`, changedAt: new Date(T0 + 60_000).toISOString(), row: { id: `w${index}` } }));
}

async function pushRows(deps: Deps, who: Who, count: number) {
  for (let start = 0; start < count; start += 99) {
    const all = rows(count).slice(start, start + 99);
    const response = await push(deps, post('sync', who, { changes: all }));
    expect(response.status).toBe(200);
  }
}

async function items(deps: Deps, accountId: string) {
  return (await deps.store.query('items', accountId)).entities;
}

describe('POST /api/account/delete', () => {
  it('deletes the rows, the email row, the account and the session, and clears the cookie', async () => {
    const { deps } = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    const b = await signIn(deps, 'b@example.com');
    await pushRows(deps, a, 250);
    await pushRows(deps, b, 3);
    const response = await deleteAccount(deps, post('account/delete', a));
    expect(response.status).toBe(200);
    expect(response.jsonBody).toEqual({ done: true });
    expect(response.cookies?.[0]).toMatchObject({ name: 'shoresh_session', value: '', maxAge: 0 });
    expect(await items(deps, a.accountId)).toEqual([]);
    expect(await deps.store.get('accounts', 'account', a.accountId)).toBeUndefined();
    expect(await deps.store.get('accounts', 'email', emailKey('a@example.com'))).toBeUndefined();
    expect((await deps.store.query('sessions', 'session')).entities).toHaveLength(1);
    // The other account is untouched.
    expect(await items(deps, b.accountId)).toHaveLength(4);
    expect(await deps.store.get('accounts', 'email', emailKey('b@example.com'))).toBeDefined();
    expect((await pull(deps, getSync(b))).status).toBe(200);
    // The deleted account's session no longer works.
    expect((await pull(deps, getSync(a))).status).toBe(401);
  });

  it('marks the account first: every other endpoint answers 401 from then on', async () => {
    const store = new SlowStore();
    const { deps, clock } = makeDeps(store);
    const a = await signIn(deps, 'a@example.com');
    await pushRows(deps, a, 150);
    store.onItemsQuery = () => { clock.time += DELETE_BUDGET_MS; };
    const response = await deleteAccount(deps, post('account/delete', a));
    expect(response.jsonBody).toEqual({ done: false });
    expect(response.cookies).toBeUndefined();
    expect(await deps.store.get('accounts', 'account', a.accountId)).toMatchObject({ deleting: true });
    expect((await pull(deps, getSync(a))).status).toBe(401);
    expect((await push(deps, post('sync', a, { changes: rows(1) }))).status).toBe(401);
  });

  it('stops after the time budget and finishes when called again', async () => {
    const store = new SlowStore();
    const { deps, clock } = makeDeps(store);
    const a = await signIn(deps, 'a@example.com');
    await pushRows(deps, a, 450);
    store.onItemsQuery = () => { clock.time += 20_000; };
    const first = await deleteAccount(deps, post('account/delete', a));
    expect(first.jsonBody).toEqual({ done: false });
    const left = (await items(deps, a.accountId)).length;
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(451);
    // Still resumable: the session and the account row are kept until the end.
    expect(await deps.store.get('accounts', 'account', a.accountId)).toBeDefined();
    store.onItemsQuery = undefined;
    const second = await deleteAccount(deps, post('account/delete', a));
    expect(second.jsonBody).toEqual({ done: true });
    expect(await items(deps, a.accountId)).toEqual([]);
    expect(await deps.store.get('accounts', 'account', a.accountId)).toBeUndefined();
    // And a third call is signed out, not an error.
    expect((await deleteAccount(deps, post('account/delete', a))).status).toBe(401);
  });

  it('gives a new, empty, working account when the email signs in after an interrupted deletion, and finishing the old one leaves it alone', async () => {
    const store = new SlowStore();
    const { deps, clock } = makeDeps(store);
    const old = await signIn(deps, 'a@example.com');
    await pushRows(deps, old, 150);
    store.onItemsQuery = () => { clock.time += DELETE_BUDGET_MS; };
    expect((await deleteAccount(deps, post('account/delete', old))).jsonBody).toEqual({ done: false });
    store.onItemsQuery = undefined;

    const fresh = await signIn(deps, 'a@example.com');
    expect(fresh.accountId).not.toBe(old.accountId);
    expect((await pull(deps, getSync(fresh))).jsonBody).toMatchObject({ changes: [], seq: 0 });
    await pushRows(deps, fresh, 2);

    const finished = await deleteAccount(deps, post('account/delete', old));
    expect(finished.jsonBody).toEqual({ done: true });
    expect(await items(deps, old.accountId)).toEqual([]);
    // The email row still points to the new account, which keeps working with its rows.
    expect(await deps.store.get('accounts', 'email', emailKey('a@example.com'))).toMatchObject({ accountId: fresh.accountId });
    const page = (await pull(deps, getSync(fresh))).jsonBody as PullPage;
    expect(page.changes).toHaveLength(2);
    expect((await push(deps, post('sync', fresh, { changes: rows(1) }))).status).toBe(200);
    expect(await findOrCreateAccount(deps, 'a@example.com')).toMatchObject({ accountId: fresh.accountId });
  });

  it('a push in flight leaves nothing behind: it answers 401 and removes its rows after the deletion said done', async () => {
    const store = new GatedStore();
    const { deps } = makeDeps(store);
    const a = await signIn(deps, 'a@example.com');
    const held = store.hold();
    const pushing = push(deps, post('sync', a, { changes: rows(3) }));
    await held.reached;
    const deleted = await deleteAccount(deps, post('account/delete', a));
    expect(deleted.jsonBody).toEqual({ done: true });
    expect(await items(deps, a.accountId)).toEqual([]);
    held.release();
    const response = await pushing;
    expect(response.status).toBe(401);
    expect(response.jsonBody).toEqual({ code: 'signed-out' });
    expect(await items(deps, a.accountId)).toEqual([]);
  });

  it('answers 401 and changes nothing when the account header differs from the session\'s', async () => {
    const { deps } = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    const b = await signIn(deps, 'b@example.com');
    await pushRows(deps, a, 2);
    for (const who of [{ cookie: a.cookie }, { cookie: a.cookie, accountId: b.accountId }]) {
      const response = await deleteAccount(deps, post('account/delete', who));
      expect(response.status).toBe(401);
    }
    expect(await items(deps, a.accountId)).toHaveLength(3);
    expect(await deps.store.get('accounts', 'account', a.accountId)).toMatchObject({ email: 'a@example.com' });
    expect((await deps.store.get('accounts', 'account', a.accountId))?.deleting).toBeUndefined();
    expect(await items(deps, b.accountId)).toEqual([]);
  });

  it('answers 401 without a session and 403 without the x-shoresh header', async () => {
    const { deps } = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    expect((await deleteAccount(deps, post('account/delete', { accountId: a.accountId }))).status).toBe(401);
    const noHeader = new HttpRequest({ method: 'POST', url: `${ORIGIN}/api/account/delete`, headers: { cookie: a.cookie, 'x-shoresh-account': a.accountId } });
    expect((await deleteAccount(deps, noHeader)).status).toBe(403);
    expect(await deps.store.get('accounts', 'account', a.accountId)).toBeDefined();
  });
});
