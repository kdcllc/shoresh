// Browser client for the read-only admin endpoints. Same-origin; the session cookie is the credential.
import type { AdminAccess, AdminAccountDetail, AdminAccountList } from '../domain/api';
import { createCaller } from './apiClient';

export interface AdminApi {
  access(): Promise<AdminAccess>;
  accounts(): Promise<AdminAccountList>;
  account(accountId: string): Promise<AdminAccountDetail>;
}

export function createAdminApi(doFetch?: typeof fetch): AdminApi {
  const call = createCaller(doFetch);
  return {
    access: () => call('GET', '/api/manage/access'),
    accounts: () => call('GET', '/api/manage/accounts'),
    account: (accountId) => call('GET', `/api/manage/account?id=${encodeURIComponent(accountId)}`),
  };
}

export const adminApi: AdminApi = createAdminApi();
