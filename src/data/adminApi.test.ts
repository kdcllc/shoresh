import { describe, expect, it } from 'vitest';
import type { AdminAccountDetail, AdminAccountList } from '../domain/api';
import { ApiError } from './apiClient';
import { createAdminApi } from './adminApi';

type Call = { url: string; init: RequestInit };

function stub(status: number, body: unknown) {
  const calls: Call[] = [];
  const doFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { calls, api: createAdminApi(doFetch) };
}

const list: AdminAccountList = { accounts: [], generatedAt: '2026-12-14T09:00:00.000Z', truncated: false };

describe('adminApi', () => {
  it('access asks GET /api/manage/access and returns the answer', async () => {
    const { calls, api } = stub(200, { admin: true });
    expect(await api.access()).toStrictEqual({ admin: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/manage/access');
    expect(calls[0]?.init.method).toBe('GET');
    expect(calls[0]?.init.credentials).toBe('same-origin');
    expect((calls[0]?.init.headers as Record<string, string>)['x-shoresh']).toBeUndefined();
  });

  it('accounts asks GET /api/manage/accounts and returns the list', async () => {
    const { calls, api } = stub(200, list);
    expect(await api.accounts()).toStrictEqual(list);
    expect(calls[0]?.url).toBe('/api/manage/accounts');
    expect(calls[0]?.init.method).toBe('GET');
  });

  it('account encodes the id into the query', async () => {
    const detail = { accountId: 'a b&c=1' } as unknown as AdminAccountDetail;
    const { calls, api } = stub(200, detail);
    expect(await api.account('a b&c=1')).toStrictEqual(detail);
    expect(calls[0]?.url).toBe('/api/manage/account?id=a%20b%26c%3D1');
    expect(calls[0]?.init.method).toBe('GET');
  });

  it.each([
    [403, 'forbidden'],
    [401, 'signed-out'],
    [404, 'not-found'],
  ] as const)('an answer of %i becomes ApiError %s', async (status, code) => {
    const { api } = stub(status, { code });
    for (const run of [() => api.access(), () => api.accounts(), () => api.account('x')]) {
      const error = await run().then(() => undefined, (e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status, code });
    }
  });

  it('a failed fetch becomes ApiError offline', async () => {
    const api = createAdminApi((async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch);
    const error = await api.accounts().then(() => undefined, (e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: 'offline' });
  });
});
