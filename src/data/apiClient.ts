// Browser client for the accounts and sync API. Same-origin only; the session lives in an HttpOnly cookie.
import type { AccountInfo, ApiErrorCode, PealimResult, PullPage, PushResult, SyncChange } from '../domain/api';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly retryAfterSeconds?: number;

  constructor(status: number, code: ApiErrorCode, retryAfterSeconds?: number) {
    super(code);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface ApiClient {
  requestCode(email: string): Promise<void>;
  verifyCode(email: string, code: string): Promise<AccountInfo>;
  me(): Promise<AccountInfo>;
  signOut(): Promise<void>;
  push(accountId: string, changes: SyncChange[]): Promise<PushResult>;
  pull(accountId: string, since: number, next?: string): Promise<PullPage>;
  /** Call again until `done` is true. */
  deleteAccount(accountId: string): Promise<{ done: boolean }>;
  lookUpPealim(word: string): Promise<PealimResult>;
}

type FetchFn = typeof fetch;

const KNOWN_CODES: ReadonlySet<string> = new Set<ApiErrorCode>([
  'offline', 'bad-request', 'forbidden', 'signed-out', 'wrong-code', 'code-expired', 'too-many', 'too-large',
  'mail-failed', 'pealim-refused', 'pealim-failed', 'not-configured', 'not-found', 'server-error',
]);

export type Caller = <T>(method: 'GET' | 'POST', path: string, options?: { body?: unknown; accountId?: string }) => Promise<T>;

/** The request function behind every API call: headers, offline and error mapping. */
export function createCaller(doFetch?: FetchFn): Caller {
  return async function call<T>(method: 'GET' | 'POST', path: string, options: { body?: unknown; accountId?: string } = {}): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (method !== 'GET') headers['x-shoresh'] = '1';
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (options.accountId !== undefined) headers['x-shoresh-account'] = options.accountId;

    let response: Response;
    let payload: unknown;
    try {
      const run = doFetch ?? globalThis.fetch.bind(globalThis);
      response = await run(path, {
        method,
        headers,
        credentials: 'same-origin',
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      });
      payload = await response.json();
    } catch {
      throw new ApiError(0, 'offline');
    }

    if (!response.ok) {
      const code = (payload as { code?: unknown } | null)?.code;
      const known: ApiErrorCode = typeof code === 'string' && KNOWN_CODES.has(code) ? (code as ApiErrorCode) : 'server-error';
      const retry = Number(response.headers.get('retry-after'));
      throw new ApiError(response.status, known, Number.isFinite(retry) && retry > 0 ? retry : undefined);
    }
    return payload as T;
  };
}

export function createApiClient(doFetch?: FetchFn): ApiClient {
  const call = createCaller(doFetch);
  return {
    async requestCode(email) {
      await call('POST', '/api/auth/request', { body: { email } });
    },
    verifyCode: (email, code) => call('POST', '/api/auth/verify', { body: { email, code } }),
    me: () => call('GET', '/api/auth/me'),
    async signOut() {
      await call('POST', '/api/auth/signout');
    },
    push: (accountId, changes) => call('POST', '/api/sync', { body: { changes }, accountId }),
    pull(accountId, since, next) {
      const query = new URLSearchParams({ since: String(since) });
      if (next !== undefined) query.set('next', next);
      return call('GET', `/api/sync?${query.toString()}`, { accountId });
    },
    deleteAccount: (accountId) => call('POST', '/api/account/delete', { accountId }),
    lookUpPealim: (word) => call('GET', `/api/pealim?q=${encodeURIComponent(word)}`),
  };
}

export const api: ApiClient = createApiClient();
