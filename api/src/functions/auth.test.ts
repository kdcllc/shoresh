// @vitest-environment node
import { HttpRequest, type HttpResponseInit } from '@azure/functions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmailClient } from '@azure/communication-email';
import { issueCode, REQUEST_LIMITS } from '../lib/auth';
import { buildDeps, getDeps, resetDeps, withDeps } from '../lib/deps';
import { createAzureMailer, type EmailClientLike, type EmailMessage } from '../lib/mailer';
import { MemoryStore } from '../lib/memoryStore';
import type { Deps, Mailer } from '../lib/ports';
import { me, requestCode, signOut, verifyCode } from './auth';

const beginSend = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@azure/communication-email', () => ({ EmailClient: vi.fn(function () { return { beginSend }; }) }));

const ORIGIN = 'https://shoresh.example';

function makeDeps(mailer?: Mailer) {
  const clock = { time: Date.UTC(2026, 0, 1) };
  const store = new MemoryStore();
  const sent: Array<{ to: string; code: string }> = [];
  const deps: Deps = {
    store,
    mailer: mailer ?? { sendCode: async (to, code) => { sent.push({ to, code }); return 'sent'; } },
    now: () => new Date(clock.time),
    baseUrl: ORIGIN,
    fetch,
  };
  return { deps, clock, store, sent };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): HttpRequest {
  return new HttpRequest({
    method: 'POST',
    url: `${ORIGIN}/api/auth/${path}`,
    headers: { 'x-shoresh': '1', 'content-type': 'application/json', ...headers },
    body: { string: typeof body === 'string' ? body : JSON.stringify(body) },
  });
}

function get(path: string, cookie?: string): HttpRequest {
  return new HttpRequest({ method: 'GET', url: `${ORIGIN}/api/auth/${path}`, headers: cookie ? { cookie } : {} });
}

function tokenOf(response: HttpResponseInit): string {
  const cookie = response.cookies?.[0];
  if (!cookie) throw new Error('no cookie');
  return cookie.value;
}

async function allRows(store: MemoryStore) {
  const found: Array<{ table: string; row: Record<string, unknown> }> = [];
  for (const [table, partition] of [['codes', 'code'], ['accounts', 'account'], ['accounts', 'email'], ['sessions', 'session'], ['limits', 'limit']] as const) {
    for (const row of (await store.query(table, partition)).entities) found.push({ table, row });
  }
  return found;
}

describe('sign-in flow', () => {
  it('requests a code, verifies it, reads the account and signs out', async () => {
    const { deps, clock, sent } = makeDeps();
    const requested = await requestCode(deps, post('request', { email: '  Someone@Example.TEST ' }));
    expect(requested.status).toBe(202);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('someone@example.test');
    expect(sent[0]?.code).toMatch(/^\d{6}$/);

    const verified = await verifyCode(deps, post('verify', { email: 'SOMEONE@example.test', code: sent[0]?.code }));
    expect(verified.status).toBe(200);
    const info = verified.jsonBody as { accountId: string; email: string; sessionEndsAt: string };
    expect(info.email).toBe('someone@example.test');
    expect(info.accountId).toBeTruthy();
    expect(info.sessionEndsAt).toBe(new Date(clock.time + 30 * 24 * 3600 * 1000).toISOString());
    expect(verified.cookies?.[0]).toMatchObject({ name: 'shoresh_session', httpOnly: true, secure: true, sameSite: 'Lax', maxAge: 30 * 24 * 3600 });

    const cookie = `shoresh_session=${tokenOf(verified)}`;
    const current = await me(deps, get('me', cookie));
    expect(current.status).toBe(200);
    expect(current.jsonBody).toEqual(info);

    const out = await signOut(deps, post('signout', {}, { cookie }));
    expect(out.status).toBe(200);
    expect(out.cookies?.[0]).toMatchObject({ name: 'shoresh_session', value: '', maxAge: 0 });
    expect((await me(deps, get('me', cookie))).status).toBe(401);
  });

  it('keeps the same account on the second sign-in and gives a new session', async () => {
    const { deps, sent } = makeDeps();
    const signIn = async () => {
      await requestCode(deps, post('request', { email: 'a@b.test' }));
      return verifyCode(deps, post('verify', { email: 'a@b.test', code: sent.at(-1)?.code }));
    };
    const first = await signIn();
    const second = await signIn();
    expect((first.jsonBody as { accountId: string }).accountId).toBe((second.jsonBody as { accountId: string }).accountId);
    expect(tokenOf(first)).not.toBe(tokenOf(second));
  });

  it('answers 202 for a known and an unknown email alike and a bad address with 400', async () => {
    const { deps, sent } = makeDeps();
    await requestCode(deps, post('request', { email: 'known@b.test' }));
    await verifyCode(deps, post('verify', { email: 'known@b.test', code: sent[0]?.code }));
    const known = await requestCode(deps, post('request', { email: 'known@b.test' }));
    const unknown = await requestCode(deps, post('request', { email: 'new@b.test' }));
    expect(known.status).toBe(202);
    expect({ ...known }).toEqual({ ...unknown });
    for (const email of ['', 'nope', 'a@b', 'a b@c.test', 42, null, 'x'.repeat(250) + '@b.test']) {
      expect((await requestCode(deps, post('request', { email }))).jsonBody).toEqual({ code: 'bad-request' });
    }
    expect((await requestCode(deps, post('request', {}))).status).toBe(400);
    expect((await requestCode(deps, post('request', 'not json'))).status).toBe(400);
    expect((await requestCode(deps, post('request', 'null'))).status).toBe(400);
    expect((await requestCode(deps, post('request', '[1]'))).status).toBe(400);
  });

  it('answers wrong-code, code-expired and bad-request on verify', async () => {
    const { deps, clock, sent } = makeDeps();
    expect((await verifyCode(deps, post('verify', { email: 'a@b.test', code: '123456' }))).jsonBody).toEqual({ code: 'code-expired' });
    await requestCode(deps, post('request', { email: 'a@b.test' }));
    const right = sent[0]?.code ?? '';
    const wrong = right === '000000' ? '000001' : '000000';
    const response = await verifyCode(deps, post('verify', { email: 'a@b.test', code: wrong }));
    expect(response.status).toBe(400);
    expect(response.jsonBody).toEqual({ code: 'wrong-code' });
    expect(response.cookies).toBeUndefined();
    for (const code of ['12345', '1234567', 'abcdef', 123456, undefined]) {
      expect((await verifyCode(deps, post('verify', { email: 'a@b.test', code }))).jsonBody).toEqual({ code: 'bad-request' });
    }
    clock.time += 10 * 60_000;
    expect((await verifyCode(deps, post('verify', { email: 'a@b.test', code: right }))).jsonBody).toEqual({ code: 'code-expired' });
  });

  it('answers 503 mail-failed when the mailer is busy or fails, and leaves no usable code', async () => {
    for (const result of ['busy', 'failed'] as const) {
      const { deps, store } = makeDeps({ sendCode: async () => result });
      const response = await requestCode(deps, post('request', { email: 'a@b.test' }));
      expect(response.status).toBe(503);
      expect(response.jsonBody).toEqual({ code: 'mail-failed' });
      expect((await store.query('codes', 'code')).entities).toHaveLength(0);
    }
  });

  it('answers 401 for me without a session and 200 for signout without one', async () => {
    const { deps } = makeDeps();
    expect((await me(deps, get('me'))).jsonBody).toEqual({ code: 'signed-out' });
    const out = await signOut(deps, post('signout', {}));
    expect(out.status).toBe(200);
    expect(out.cookies?.[0]).toMatchObject({ value: '', maxAge: 0 });
  });
});

describe('stored data', () => {
  it('holds neither the code nor the token, and the email only in the account row', async () => {
    const { deps, store, sent } = makeDeps();
    await requestCode(deps, post('request', { email: 'private@example.test' }));
    const code = sent[0]?.code ?? '';
    const before = await allRows(store);
    expect(before.some((r) => r.table === 'codes')).toBe(true);
    const verified = await verifyCode(deps, post('verify', { email: 'private@example.test', code }));
    const token = tokenOf(verified);
    const rows = [...before, ...(await allRows(store))];
    for (const { row } of rows) expect(Object.values(row)).not.toContain(code);
    for (const { row } of await allRows(store)) {
      expect(JSON.stringify(row)).not.toContain(token);
      expect(Object.values(row)).not.toContain(code);
    }
    const withEmail = rows.filter(({ row }) => JSON.stringify(row).includes('private@example.test'));
    expect(withEmail.length).toBeGreaterThan(0);
    expect(new Set(withEmail.map((r) => `${r.table}/${String(r.row.partition)}`))).toEqual(new Set(['accounts/account']));
    expect((await allRows(store)).some((r) => r.table === 'codes')).toBe(false);
  });
});

describe('guessing', () => {
  it('counts ten parallel wrong guesses as at most 5 attempts, after which the right code fails', async () => {
    const { deps, sent } = makeDeps();
    await requestCode(deps, post('request', { email: 'a@b.test' }));
    const right = sent[0]?.code ?? '';
    const wrong = right === '111111' ? '222222' : '111111';
    const responses = await Promise.all(Array.from({ length: 10 }, () => verifyCode(deps, post('verify', { email: 'a@b.test', code: wrong }))));
    const codes = responses.map((r) => (r.jsonBody as { code: string }).code);
    expect(codes.filter((c) => c === 'wrong-code').length).toBeLessThanOrEqual(5);
    expect(codes.filter((c) => c === 'wrong-code').length + codes.filter((c) => c === 'code-expired').length).toBe(10);
    const last = await verifyCode(deps, post('verify', { email: 'a@b.test', code: right }));
    expect(last.status).toBe(400);
    expect(last.jsonBody).toEqual({ code: 'code-expired' });
  });
});

describe('request limits', () => {
  it('are the limits of the contract: 3 per 15 minutes, 10 per day per email, 20 per hour per address, 60 per hour and 300 per day in total', () => {
    expect(REQUEST_LIMITS).toEqual({
      perEmail15Minutes: { max: 3, windowSeconds: 900 },
      perEmailDay: { max: 10, windowSeconds: 86_400 },
      perAddressHour: { max: 20, windowSeconds: 3600 },
      totalHour: { max: 60, windowSeconds: 3600 },
      totalDay: { max: 300, windowSeconds: 86_400 },
    });
  });

  const HOUR = 3600_000;
  const MINUTE = 60_000;
  const send = (deps: Deps, email: string, address = '10.0.0.1') => requestCode(deps, post('request', { email }, { 'x-forwarded-for': address }));

  it('3 per email per 15 minutes, then Retry-After, then open again', async () => {
    const { deps, clock } = makeDeps();
    for (let i = 0; i < 3; i += 1) expect((await send(deps, 'a@b.test')).status).toBe(202);
    clock.time += 5 * MINUTE;
    const refused = await send(deps, 'a@b.test');
    expect(refused.status).toBe(429);
    expect(refused.jsonBody).toEqual({ code: 'too-many' });
    expect(refused.headers).toMatchObject({ 'Retry-After': String(10 * 60) });
    expect((await send(deps, 'other@b.test')).status).toBe(202);
    clock.time += 10 * MINUTE;
    expect((await send(deps, 'a@b.test')).status).toBe(202);
  });

  it('10 per email per day', async () => {
    const { deps, clock } = makeDeps();
    for (let i = 0; i < 10; i += 1) {
      expect((await send(deps, 'a@b.test')).status).toBe(202);
      clock.time += 16 * MINUTE;
    }
    expect((await send(deps, 'a@b.test')).status).toBe(429);
    clock.time += 24 * HOUR;
    expect((await send(deps, 'a@b.test')).status).toBe(202);
  });

  it('20 per network address per hour', async () => {
    const { deps, clock } = makeDeps();
    for (let i = 0; i < 20; i += 1) expect((await send(deps, `u${i}@b.test`)).status).toBe(202);
    expect((await send(deps, 'late@b.test')).status).toBe(429);
    expect((await send(deps, 'late@b.test', '10.0.0.2')).status).toBe(202);
    clock.time += HOUR;
    expect((await send(deps, 'late@b.test')).status).toBe(202);
  });

  it('60 in total per hour', async () => {
    const { deps, clock } = makeDeps();
    for (let i = 0; i < 60; i += 1) expect((await send(deps, `u${i}@b.test`, `10.1.${i}.1`)).status).toBe(202);
    expect((await send(deps, 'late@b.test', '10.2.0.1')).status).toBe(429);
    clock.time += HOUR;
    expect((await send(deps, 'late@b.test', '10.2.0.1')).status).toBe(202);
  });

  it('300 in total per day', async () => {
    const { deps, clock } = makeDeps();
    let n = 0;
    for (let block = 0; block < 300 / 50; block += 1) {
      for (let i = 0; i < 50; i += 1, n += 1) expect((await send(deps, `u${n}@b.test`, `10.${block}.${i}.1`)).status).toBe(202);
      clock.time += HOUR;
    }
    expect((await send(deps, 'late@b.test', '10.9.0.1')).status).toBe(429);
    clock.time += 24 * HOUR;
    expect((await send(deps, 'late@b.test', '10.9.0.1')).status).toBe(202);
  });

  it('stores no email or network address in clear in the limit rows', async () => {
    const { deps, store } = makeDeps();
    await send(deps, 'private@example.test', '203.0.113.9');
    const text = JSON.stringify((await store.query('limits', 'limit')).entities);
    expect(text).not.toContain('private');
    expect(text).not.toContain('203.0.113.9');
  });
});

describe('addresses', () => {
  it.each(['a,b@c.test', 'a@b.test;c@d.test', 'a<b>@c.test', '"a"@c.test', 'a(b)@c.test', 'a\u0000b@c.test', 'a\u200bb@c.test', 'a\u202eb@c.test', 'a\tb@c.test', 'a\u00a0b@c.test', 'a\u2028b@c.test'])('refuses %j', async (email) => {
    const { deps, sent } = makeDeps();
    expect((await requestCode(deps, post('request', { email }))).jsonBody).toEqual({ code: 'bad-request' });
    expect(sent).toHaveLength(0);
  });

  it('still accepts an ordinary address with a plus tag', async () => {
    const { deps } = makeDeps();
    expect((await requestCode(deps, post('request', { email: 'first.last+tag@example.test' }))).status).toBe(202);
  });
});

describe('a slow mail failure', () => {
  it('removes its own code but never a newer one', async () => {
    const { deps, store } = makeDeps();
    let newer = '';
    const slow: Deps = { ...deps, mailer: { sendCode: async () => { newer = await issueCode(deps, 'a@b.test'); return 'failed'; } } };
    expect((await requestCode(slow, post('request', { email: 'a@b.test' }))).status).toBe(503);
    expect(await store.get('codes', 'code', (await import('../lib/auth')).emailKey('a@b.test'))).toBeDefined();
    const ok = await verifyCode(deps, post('verify', { email: 'a@b.test', code: newer }));
    expect(ok.status).toBe(200);
  });
});

describe('settings and wiring', () => {
  const SETTINGS = ['TABLES_CONNECTION_STRING', 'ACS_CONNECTION_STRING', 'ACS_SENDER_ADDRESS', 'APP_BASE_URL'] as const;
  const complete: Record<string, string> = {
    TABLES_CONNECTION_STRING: 'UseDevelopmentStorage=true',
    ACS_CONNECTION_STRING: 'endpoint=https://x.communication.azure.com/;accesskey=abc',
    ACS_SENDER_ADDRESS: 'noreply@example.test',
    APP_BASE_URL: ORIGIN,
  };
  const env = (skip?: string, extra: Record<string, string> = {}) => ({ ...complete, ...extra, ...(skip ? { [skip]: '' } : {}) });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetDeps();
    vi.restoreAllMocks();
    beginSend.mockClear();
  });

  it.each(SETTINGS)('answers 503 not-configured when %s is missing, without naming it', async (missing) => {
    for (const name of SETTINGS) vi.stubEnv(name, name === missing ? '' : (complete[name] ?? ''));
    resetDeps();
    const handler = vi.fn(async () => json200());
    const response = await withDeps(handler)(post('request', { email: 'a@b.test' }));
    expect(response.status).toBe(503);
    expect(response.jsonBody).toEqual({ code: 'not-configured' });
    expect(JSON.stringify(response)).not.toContain(missing);
    expect(handler).not.toHaveBeenCalled();
    expect(() => buildDeps(env(missing))).toThrow();
  });

  it('passes the built deps to the handler when everything is set', async () => {
    for (const name of SETTINGS) vi.stubEnv(name, complete[name] ?? '');
    resetDeps();
    const handler = vi.fn(async (deps: Deps) => ({ status: 200, jsonBody: { base: deps.baseUrl } }));
    expect((await withDeps(handler)(get('me'))).jsonBody).toEqual({ base: ORIGIN });
  });

  it('turns a throwing handler into 500 server-error', async () => {
    for (const name of SETTINGS) vi.stubEnv(name, complete[name] ?? '');
    resetDeps();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await withDeps(async () => { throw new Error('secret detail'); })(get('me'));
    expect(response.status).toBe(500);
    expect(JSON.stringify(response)).not.toContain('secret');
  });

  it('builds the deps once', () => {
    for (const name of SETTINGS) vi.stubEnv(name, complete[name] ?? '');
    resetDeps();
    expect(getDeps()).toBe(getDeps());
  });

  it('prints the code only when the connection string is exactly local-console', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await buildDeps(env(undefined, { ACS_CONNECTION_STRING: 'local-console' })).mailer.sendCode('a@b.test', '424242');
    expect(JSON.stringify(log.mock.calls)).toContain('424242');
    expect(beginSend).not.toHaveBeenCalled();
    log.mockClear();
    for (const value of ['local-console ', 'LOCAL-CONSOLE', 'local-console2', complete.ACS_CONNECTION_STRING ?? '']) {
      await buildDeps(env(undefined, { ACS_CONNECTION_STRING: value })).mailer.sendCode('a@b.test', '424242');
    }
    expect(log).not.toHaveBeenCalled();
    expect(beginSend).toHaveBeenCalledTimes(4);
    expect(EmailClient).toHaveBeenCalled();
  });
});

function json200() {
  return { status: 200 };
}

describe('cross-site protection', () => {
  const posts = [
    ['request', requestCode, { email: 'a@b.test' }],
    ['verify', verifyCode, { email: 'a@b.test', code: '123456' }],
    ['signout', signOut, {}],
  ] as const;

  it.each(posts)('POST %s without x-shoresh is refused', async (path, handler, body) => {
    const { deps, sent } = makeDeps();
    const request = new HttpRequest({ method: 'POST', url: `${ORIGIN}/api/auth/${path}`, headers: { 'content-type': 'application/json' }, body: { string: JSON.stringify(body) } });
    const response = await handler(deps, request);
    expect(response.status).toBe(403);
    expect(response.jsonBody).toEqual({ code: 'forbidden' });
    expect(sent).toHaveLength(0);
  });

  it.each(posts)('POST %s from another origin is refused', async (path, handler, body) => {
    const { deps, sent } = makeDeps();
    const response = await handler(deps, post(path, body, { origin: 'https://evil.example' }));
    expect(response.status).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it('accepts the site origin', async () => {
    const { deps } = makeDeps();
    expect((await requestCode(deps, post('request', { email: 'a@b.test' }, { origin: ORIGIN }))).status).toBe(202);
  });

  it('a signout from another origin leaves the session alone', async () => {
    const { deps, sent } = makeDeps();
    await requestCode(deps, post('request', { email: 'a@b.test' }));
    const verified = await verifyCode(deps, post('verify', { email: 'a@b.test', code: sent[0]?.code }));
    const cookie = `shoresh_session=${tokenOf(verified)}`;
    expect((await signOut(deps, post('signout', {}, { origin: 'https://evil.example', cookie }))).status).toBe(403);
    expect((await me(deps, get('me', cookie))).status).toBe(200);
  });
});

describe('logging', () => {
  afterEach(() => vi.restoreAllMocks());

  it('passes no email, code or token to any log call over a whole flow with the Azure mailer faked', async () => {
    const calls: unknown[][] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { calls.push(args); });
    const messages: EmailMessage[] = [];
    const client: EmailClientLike = { beginSend: async (message) => { messages.push(message); return {}; } };
    const { deps } = makeDeps(createAzureMailer('endpoint=secret-connection-string', 'noreply@example.test', () => client));

    const email = 'private.person@example.test';
    await requestCode(deps, post('request', { email }));
    const code = /\b(\d{6})\b/.exec(messages[0]?.content.plainText ?? '')?.[1] ?? '';
    expect(code).toHaveLength(6);
    await verifyCode(deps, post('verify', { email, code: code === '000000' ? '000001' : '000000' }));
    const verified = await verifyCode(deps, post('verify', { email, code }));
    const token = tokenOf(verified);
    await me(deps, get('me', `shoresh_session=${token}`));
    await signOut(deps, post('signout', {}, { cookie: `shoresh_session=${token}` }));
    // a failing store drives the error path too
    const broken: Deps = { ...deps, store: { ...deps.store, get: async () => { throw new TypeError(`failed for ${email} ${code} ${token}`); }, write: deps.store.write.bind(deps.store), transact: deps.store.transact.bind(deps.store), query: deps.store.query.bind(deps.store) } };
    const { guard } = await import('../lib/http');
    const crashed = await guard(me)(broken, get('me', `shoresh_session=${token}`));
    expect(crashed.status).toBe(500);

    const logged = JSON.stringify(calls);
    expect(logged).toContain('TypeError');
    for (const secret of [email, 'private.person', code, token, 'secret-connection-string']) expect(logged).not.toContain(secret);
    expect(JSON.stringify(crashed)).not.toContain(email);
  });
});
