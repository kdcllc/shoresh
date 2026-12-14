// @vitest-environment node
import { HttpRequest } from '@azure/functions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountHeader, checkOrigin, clearedSessionCookie, clientAddress, fail, guard, json, readCookie, readJson, sessionCookie } from './http';

function request(method: string, headers: Record<string, string> = {}, body?: string): HttpRequest {
  return new HttpRequest({ method, url: 'https://shoresh.example/api/x', headers, ...(body !== undefined ? { body: { string: body } } : {}) });
}

describe('json and fail', () => {
  it('always sends no-store', () => {
    expect(json(200, { a: 1 })).toMatchObject({ status: 200, jsonBody: { a: 1 }, headers: { 'Cache-Control': 'no-store' } });
    expect(fail(403, 'forbidden').headers).toMatchObject({ 'Cache-Control': 'no-store' });
  });

  it('puts only the code in the body and the wait in Retry-After', () => {
    const response = fail(429, 'too-many', 30);
    expect(response.jsonBody).toEqual({ code: 'too-many' });
    expect(response.headers).toMatchObject({ 'Retry-After': '30', 'Cache-Control': 'no-store' });
    expect(fail(400, 'bad-request').headers).not.toHaveProperty('Retry-After');
  });
});

describe('guard', () => {
  afterEach(() => vi.restoreAllMocks());

  it('passes a normal response through with its arguments', async () => {
    const wrapped = guard(async (a: number) => json(200, { a }));
    expect((await wrapped(5)).jsonBody).toEqual({ a: 5 });
  });

  it('turns a thrown error into 500 server-error and logs only its name', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await guard(async () => {
      throw new TypeError('connection string AccountKey=secret');
    })();
    expect(response.status).toBe(500);
    expect(response.jsonBody).toEqual({ code: 'server-error' });
    expect(JSON.stringify(response)).not.toContain('AccountKey');
    expect(JSON.stringify(log.mock.calls)).toContain('TypeError');
    expect(JSON.stringify(log.mock.calls)).not.toContain('AccountKey');
  });
});

describe('readJson', () => {
  it('parses a body within the limit', async () => {
    expect(await readJson(request('POST', {}, '{"a":1}'), 100)).toEqual({ ok: true, value: { a: 1 } });
  });

  it('accepts a body of exactly maxBytes and rejects one byte more with 413', async () => {
    const body = '{"a":1}';
    const size = Buffer.byteLength(body);
    expect(await readJson(request('POST', {}, body), size)).toMatchObject({ ok: true });
    const over = await readJson(request('POST', {}, body), size - 1);
    expect(over).toMatchObject({ ok: false, response: { status: 413, jsonBody: { code: 'too-large' } } });
  });

  it('counts UTF-8 bytes, not characters', async () => {
    const body = JSON.stringify('שלום');
    expect(Buffer.byteLength(body)).toBe(10);
    expect(await readJson(request('POST', {}, body), 7)).toMatchObject({ ok: false, response: { status: 413 } });
    expect(await readJson(request('POST', {}, body), 10)).toMatchObject({ ok: true });
  });

  it('rejects by the declared length before reading', async () => {
    const result = await readJson(request('POST', { 'content-length': '5000' }, '{}'), 100);
    expect(result).toMatchObject({ ok: false, response: { status: 413 } });
  });

  it('answers 400 bad-request for malformed JSON and for no body', async () => {
    expect(await readJson(request('POST', {}, '{nope'), 100)).toMatchObject({ ok: false, response: { status: 400, jsonBody: { code: 'bad-request' } } });
    expect(await readJson(request('POST'), 100)).toMatchObject({ ok: false, response: { status: 400 } });
  });
});

describe('checkOrigin', () => {
  const base = 'https://shoresh.example/some/path';

  it('lets every GET through', () => {
    expect(checkOrigin(request('GET', { origin: 'https://evil.example' }), base)).toBeUndefined();
  });

  it('rejects a non-GET without x-shoresh: 1', () => {
    expect(checkOrigin(request('POST'), base)).toMatchObject({ status: 403, jsonBody: { code: 'forbidden' } });
    expect(checkOrigin(request('POST', { 'x-shoresh': '0' }), base)?.status).toBe(403);
  });

  it('rejects an Origin other than the base URL origin', () => {
    expect(checkOrigin(request('POST', { 'x-shoresh': '1', origin: 'https://evil.example' }), base)?.status).toBe(403);
    expect(checkOrigin(request('POST', { 'x-shoresh': '1', origin: 'http://shoresh.example' }), base)?.status).toBe(403);
  });

  it('accepts the matching origin, or no Origin header', () => {
    expect(checkOrigin(request('POST', { 'x-shoresh': '1', origin: 'https://shoresh.example' }), base)).toBeUndefined();
    expect(checkOrigin(request('POST', { 'x-shoresh': '1' }), base)).toBeUndefined();
  });
});

describe('cookies', () => {
  it('reads a named cookie among several', () => {
    const req = request('GET', { cookie: 'a=1; shoresh_session=tok=en; b=2' });
    expect(readCookie(req, 'shoresh_session')).toBe('tok=en');
    expect(readCookie(req, 'missing')).toBeUndefined();
    expect(readCookie(request('GET'), 'a')).toBeUndefined();
  });

  it('builds the session cookie HttpOnly, Secure, SameSite=Lax and cleared with max age 0', () => {
    expect(sessionCookie('tok', 3600)).toEqual({ name: 'shoresh_session', value: 'tok', httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: 3600 });
    expect(clearedSessionCookie()).toMatchObject({ name: 'shoresh_session', value: '', httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: 0 });
  });
});

describe('accountHeader and clientAddress', () => {
  it('returns the account header or undefined', () => {
    expect(accountHeader(request('GET', { 'x-shoresh-account': 'acc1' }))).toBe('acc1');
    expect(accountHeader(request('GET'))).toBeUndefined();
  });

  it('takes the last forwarded address without its port', () => {
    expect(clientAddress(request('GET', { 'x-forwarded-for': '1.1.1.1, 2.2.2.2:5555' }))).toBe('2.2.2.2');
    expect(clientAddress(request('GET', { 'x-forwarded-for': '3.3.3.3' }))).toBe('3.3.3.3');
    expect(clientAddress(request('GET', { 'x-forwarded-for': '1.1.1.1, [2001:db8::1]:443' }))).toBe('2001:db8::1');
    expect(clientAddress(request('GET', { 'x-forwarded-for': '2001:db8::1' }))).toBe('2001:db8::1');
  });

  it('defaults to unknown', () => {
    expect(clientAddress(request('GET'))).toBe('unknown');
  });
});
