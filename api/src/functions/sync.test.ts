// @vitest-environment node
import { HttpRequest, type HttpResponseInit } from '@azure/functions';
import { describe, expect, it } from 'vitest';
import { MAX_PUSH_BYTES, MAX_PUSH_CHANGES, type PullPage, type PushResult, type SyncChange } from '../../../src/domain/api';
import { findOrCreateAccount, startSession } from '../lib/auth';
import { encodeCursor } from '../lib/items';
import { MemoryStore } from '../lib/memoryStore';
import { ConflictError, type Deps, type TableName, type WriteOp } from '../lib/ports';
import { pull, push } from './sync';

const ORIGIN = 'https://shoresh.example';
const T0 = Date.UTC(2026, 0, 1);

class FailingStore extends MemoryStore {
  conflicts = false;
  queryError: unknown;
  override async query(table: TableName, partition: string, options: { seqAbove?: number; limit?: number; next?: string } = {}) {
    if (this.queryError !== undefined && options.next !== undefined) throw this.queryError;
    return super.query(table, partition, options);
  }
  override async transact(table: TableName, ops: WriteOp[]): Promise<void> {
    if (this.conflicts) throw new ConflictError('busy');
    return super.transact(table, ops);
  }
}

function makeDeps(store: MemoryStore = new MemoryStore()): Deps {
  return { store, mailer: { sendCode: async () => 'sent' }, now: () => new Date(T0 + 3_600_000), baseUrl: ORIGIN, fetch };
}

async function signIn(deps: Deps, email: string) {
  const account = await findOrCreateAccount(deps, email);
  const session = await startSession(deps, account.accountId);
  return { accountId: account.accountId, cookie: `shoresh_session=${session.token}` };
}

function change(id: string, minutes: number, extra: Record<string, unknown> = {}): SyncChange {
  return { table: 'words', id, changedAt: new Date(T0 + minutes * 60_000).toISOString(), row: { id, ...extra } };
}

function pushRequest(body: unknown, who?: { accountId?: string; cookie?: string }, headers: Record<string, string> = {}): HttpRequest {
  const sent: Record<string, string> = { 'x-shoresh': '1', 'content-type': 'application/json', ...headers };
  if (who?.cookie) sent.cookie = who.cookie;
  if (who?.accountId) sent['x-shoresh-account'] = who.accountId;
  return new HttpRequest({ method: 'POST', url: `${ORIGIN}/api/sync`, headers: sent, body: { string: typeof body === 'string' ? body : JSON.stringify(body) } });
}

function pullRequest(query: string, who?: { accountId?: string; cookie?: string }): HttpRequest {
  const sent: Record<string, string> = {};
  if (who?.cookie) sent.cookie = who.cookie;
  if (who?.accountId) sent['x-shoresh-account'] = who.accountId;
  return new HttpRequest({ method: 'GET', url: `${ORIGIN}/api/sync${query}`, headers: sent });
}

function body<T>(response: HttpResponseInit): T {
  return response.jsonBody as T;
}

async function storedRows(deps: Deps, accountId: string) {
  return (await deps.store.query('items', accountId)).entities;
}

describe('POST /api/sync and GET /api/sync', () => {
  it('lets two devices of one account push and pull in turn', async () => {
    const deps = makeDeps();
    const phone = await signIn(deps, 'a@example.com');
    const laptop = { ...phone };
    const pushed = await push(deps, pushRequest({ changes: [change('a', 1, { v: 1 })] }, phone));
    expect(pushed.status).toBe(200);
    expect(body<PushResult>(pushed)).toEqual({ seq: 1, rejected: [] });
    await push(deps, pushRequest({ changes: [{ ...change('a', 2), row: null }] }, laptop));
    const pulled = body<PullPage>(await pull(deps, pullRequest('?since=0', laptop)));
    expect(pulled.changes).toEqual([{ table: 'words', id: 'a', changedAt: new Date(T0 + 120_000).toISOString(), row: null }]);
    expect(pulled.seq).toBe(2);
  });

  it('answers 401 and writes nothing when the account header is missing or another account\'s', async () => {
    const deps = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    const b = await signIn(deps, 'b@example.com');
    for (const who of [{ cookie: a.cookie }, { cookie: a.cookie, accountId: b.accountId }, { cookie: a.cookie, accountId: 'x' }]) {
      const response = await push(deps, pushRequest({ changes: [change('a', 1)] }, who));
      expect(response.status).toBe(401);
      expect(response.jsonBody).toEqual({ code: 'signed-out' });
      expect((await pull(deps, pullRequest('?since=0', who))).status).toBe(401);
    }
    expect(await storedRows(deps, a.accountId)).toEqual([]);
    expect(await storedRows(deps, b.accountId)).toEqual([]);
  });

  it('answers 401 without a session or with an unknown one', async () => {
    const deps = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    expect((await push(deps, pushRequest({ changes: [] }, { accountId: a.accountId }))).status).toBe(401);
    expect((await push(deps, pushRequest({ changes: [] }, { accountId: a.accountId, cookie: 'shoresh_session=unknown' }))).status).toBe(401);
    expect((await pull(deps, pullRequest('?since=0', { accountId: a.accountId }))).status).toBe(401);
  });

  it('keeps the rows of one account away from another', async () => {
    const deps = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    const b = await signIn(deps, 'b@example.com');
    await push(deps, pushRequest({ changes: [change('mine', 1)] }, a));
    await push(deps, pushRequest({ changes: [change('theirs', 1)] }, b));
    expect(body<PullPage>(await pull(deps, pullRequest('?since=0', a))).changes.map((item) => item.id)).toEqual(['mine']);
    expect(body<PullPage>(await pull(deps, pullRequest('?since=0', b))).changes.map((item) => item.id)).toEqual(['theirs']);
    expect((await storedRows(deps, a.accountId)).map((row) => row.row)).toEqual(['!seq', 'words:mine']);
  });

  it('refuses a push without the x-shoresh header or from another origin', async () => {
    const deps = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    const noHeader = new HttpRequest({ method: 'POST', url: `${ORIGIN}/api/sync`, headers: { cookie: a.cookie, 'x-shoresh-account': a.accountId }, body: { string: '{"changes":[]}' } });
    expect((await push(deps, noHeader)).status).toBe(403);
    expect((await push(deps, pushRequest({ changes: [] }, a, { origin: 'https://evil.example' }))).status).toBe(403);
  });

  it('answers 413 for too many changes or too many bytes, and writes nothing', async () => {
    const deps = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    const many = Array.from({ length: MAX_PUSH_CHANGES + 1 }, (_, index) => change(`w${index}`, 1));
    const response = await push(deps, pushRequest({ changes: many }, a));
    expect(response.status).toBe(413);
    expect(response.jsonBody).toEqual({ code: 'too-large' });
    const text = JSON.stringify({ changes: [change('big', 1, { text: 'x'.repeat(MAX_PUSH_BYTES) })] });
    expect((await push(deps, pushRequest(text, a))).status).toBe(413);
    expect(await storedRows(deps, a.accountId)).toEqual([]);
    expect((await push(deps, pushRequest({ changes: many.slice(0, MAX_PUSH_CHANGES) }, a))).status).toBe(200);
  });

  it('answers 400 for a body that is not {changes: []}', async () => {
    const deps = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    for (const bad of ['not json', '[]', 'null', '{}', '{"changes":"x"}']) expect((await push(deps, pushRequest(bad, a))).status).toBe(400);
  });

  it('reports rejected changes and stores the rest, a story over the limit included', async () => {
    const deps = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    const big = { table: 'stories', id: 's', changedAt: change('s', 1).changedAt, row: { id: 's', text: 'x'.repeat(400_001) } };
    const response = await push(deps, pushRequest({ changes: [big, change('ok', 1)] }, a));
    expect(body<PushResult>(response).rejected).toEqual([{ table: 'stories', id: 's', reason: 'too-large' }]);
    expect(body<PullPage>(await pull(deps, pullRequest('?since=0', a))).changes.map((item) => item.id)).toEqual(['ok']);
  });

  it('answers 503 server-error when concurrent pushes keep winning', async () => {
    const store = new FailingStore();
    const deps = makeDeps(store);
    const a = await signIn(deps, 'a@example.com');
    store.conflicts = true;
    const response = await push(deps, pushRequest({ changes: [change('a', 1)] }, a));
    expect(response.status).toBe(503);
    expect(response.jsonBody).toEqual({ code: 'server-error' });
  });

  it('answers 400 for a bad since or next', async () => {
    const deps = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    for (const query of ['?since=-1', '?since=abc', '?since=1.5', '?since=', '?since=1&next=%21%21', `?since=1&next=${'a'.repeat(9000)}`]) {
      const response = await pull(deps, pullRequest(query, a));
      expect(response.status, query).toBe(400);
      expect(response.jsonBody).toEqual({ code: 'bad-request' });
    }
    expect((await pull(deps, pullRequest(`?since=0&next=${encodeCursor({ since: 0, seq: 0, token: '' })}`, a))).status).toBe(200);
  });

  it('answers 400 for a garbage store token inside next and 500 for other store errors', async () => {
    const store = new FailingStore();
    const deps = makeDeps(store);
    const a = await signIn(deps, 'a@example.com');
    const next = encodeCursor({ since: 0, seq: 0, token: 'garbage' });
    store.queryError = Object.assign(new Error('bad request'), { statusCode: 400 });
    const bad = await pull(deps, pullRequest(`?since=0&next=${next}`, a));
    expect(bad.status).toBe(400);
    expect(bad.jsonBody).toEqual({ code: 'bad-request' });
    store.queryError = Object.assign(new Error('unavailable'), { statusCode: 503 });
    // Unwrapped here: withDeps turns the throw into 500.
    await expect(pull(deps, pullRequest(`?since=0&next=${next}`, a))).rejects.toThrow('unavailable');
  });

  it('pages a pull with next and keeps seq the same on every page', async () => {
    const deps = makeDeps();
    const a = await signIn(deps, 'a@example.com');
    for (let start = 0; start < 600; start += 99) {
      const changes = Array.from({ length: Math.min(99, 600 - start) }, (_, index) => change(`w${String(start + index).padStart(3, '0')}`, 1));
      await push(deps, pushRequest({ changes }, a));
    }
    const first = body<PullPage>(await pull(deps, pullRequest('?since=0', a)));
    expect(first.changes).toHaveLength(500);
    const second = body<PullPage>(await pull(deps, pullRequest(`?since=0&next=${encodeURIComponent(first.next ?? '')}`, a)));
    expect(second.changes).toHaveLength(100);
    expect(second.next).toBeUndefined();
    expect([first.seq, second.seq]).toEqual([600, 600]);
  });
});
