import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './apiClient';

type Call = { url: string; init: RequestInit };

function stub(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: Call[] = [];
  const doFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(text, { status, headers });
  }) as unknown as typeof fetch;
  return { calls, client: createApiClient(doFetch) };
}

const header = (call: Call | undefined, name: string) => (call?.init.headers as Record<string, string> | undefined)?.[name];

describe('apiClient requests', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('requestCode posts the email with x-shoresh', async () => {
    const { calls, client } = stub(202, {});
    await client.requestCode('a@b.co');
    expect(calls[0]?.url).toBe('/api/auth/request');
    expect(calls[0]?.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ email: 'a@b.co' });
    expect(header(calls[0], 'x-shoresh')).toBe('1');
    expect(header(calls[0], 'content-type')).toBe('application/json');
    expect(calls[0]?.init.credentials).toBe('same-origin');
  });

  it('verifyCode posts email and code and returns the account', async () => {
    const info = { accountId: 'a1', email: 'a@b.co', sessionEndsAt: '2030-01-01T00:00:00Z' };
    const { calls, client } = stub(200, info);
    expect(await client.verifyCode('a@b.co', '123456')).toEqual(info);
    expect(calls[0]?.url).toBe('/api/auth/verify');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ email: 'a@b.co', code: '123456' });
  });

  it('GET calls send no x-shoresh header', async () => {
    const { calls, client } = stub(200, { accountId: 'a1', email: 'e', sessionEndsAt: 's' });
    await client.me();
    expect(calls[0]?.url).toBe('/api/auth/me');
    expect(calls[0]?.init.method).toBe('GET');
    expect(header(calls[0], 'x-shoresh')).toBeUndefined();
  });

  it('signOut posts with x-shoresh', async () => {
    const { calls, client } = stub(200, {});
    await client.signOut();
    expect(calls[0]?.url).toBe('/api/auth/signout');
    expect(header(calls[0], 'x-shoresh')).toBe('1');
  });

  it('push sends the changes and the account header', async () => {
    const { calls, client } = stub(200, { seq: 4, rejected: [] });
    const change = { table: 'words' as const, id: 'w1', changedAt: '2030-01-01T00:00:00Z', row: null };
    expect(await client.push('acc9', [change])).toEqual({ seq: 4, rejected: [] });
    expect(calls[0]?.url).toBe('/api/sync');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ changes: [change] });
    expect(header(calls[0], 'x-shoresh-account')).toBe('acc9');
    expect(header(calls[0], 'x-shoresh')).toBe('1');
  });

  it('pull builds the query, with and without a continuation, and sends the account header', async () => {
    const { calls, client } = stub(200, { changes: [], seq: 7 });
    await client.pull('acc9', 3);
    await client.pull('acc9', 3, 'tok en');
    expect(calls[0]?.url).toBe('/api/sync?since=3');
    expect(calls[1]?.url).toBe('/api/sync?since=3&next=tok+en');
    expect(header(calls[0], 'x-shoresh-account')).toBe('acc9');
    expect(header(calls[0], 'x-shoresh')).toBeUndefined();
  });

  it('deleteAccount posts with the account header', async () => {
    const { calls, client } = stub(200, { done: false });
    expect(await client.deleteAccount('acc9')).toEqual({ done: false });
    expect(calls[0]?.url).toBe('/api/account/delete');
    expect(header(calls[0], 'x-shoresh-account')).toBe('acc9');
    expect(header(calls[0], 'x-shoresh')).toBe('1');
  });

  it('lookUpPealim encodes the word', async () => {
    const result = { word: 'a&b', matches: [], others: [] };
    const { calls, client } = stub(200, result);
    expect(await client.lookUpPealim('a&b')).toEqual(result);
    expect(calls[0]?.url).toBe('/api/pealim?q=a%26b');
  });

  it('reads globalThis.fetch at each call, not at creation', async () => {
    const client = createApiClient();
    const first = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', first);
    await client.signOut();
    const second = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', second);
    await client.signOut();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('apiClient errors', () => {
  it('throws ApiError with the status and code of a non-2xx answer', async () => {
    const { client } = stub(401, { code: 'signed-out' });
    await expect(client.me()).rejects.toMatchObject({ name: 'ApiError', status: 401, code: 'signed-out' });
    await expect(client.me()).rejects.toBeInstanceOf(ApiError);
  });

  it('carries Retry-After as retryAfterSeconds', async () => {
    const { client } = stub(429, { code: 'too-many' }, { 'Retry-After': '42' });
    await expect(client.requestCode('a@b.co')).rejects.toMatchObject({ status: 429, code: 'too-many', retryAfterSeconds: 42 });
  });

  it('leaves retryAfterSeconds out when there is no header', async () => {
    const { client } = stub(429, { code: 'too-many' });
    const error = await client.requestCode('a@b.co').catch((e: ApiError) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).retryAfterSeconds).toBeUndefined();
  });

  it('maps an unknown code to server-error', async () => {
    const { client } = stub(500, { code: 'something-else' });
    await expect(client.me()).rejects.toMatchObject({ status: 500, code: 'server-error' });
  });

  it('throws offline with status 0 when the network fails', async () => {
    const client = createApiClient((async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch);
    await expect(client.me()).rejects.toMatchObject({ status: 0, code: 'offline' });
  });

  it('throws offline with status 0 for a non-JSON answer, success or not', async () => {
    await expect(stub(200, '<html>gateway</html>').client.me()).rejects.toMatchObject({ status: 0, code: 'offline' });
    await expect(stub(502, '<html>bad gateway</html>').client.me()).rejects.toMatchObject({ status: 0, code: 'offline' });
  });
});
