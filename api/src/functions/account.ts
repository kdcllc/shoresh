import { app, type HttpRequest, type HttpResponseInit } from '@azure/functions';
import { emailKey } from '../lib/auth';
import { withDeps } from '../lib/deps';
import { checkOrigin, clearedSessionCookie, json } from '../lib/http';
import { deleteAllItems, requireOwnAccount } from '../lib/items';
import { ConflictError, type Deps } from '../lib/ports';

/** Work stops after this long and the client calls again. */
export const DELETE_BUDGET_MS = 30_000;
const ACCOUNT_PARTITION = 'account';
const EMAIL_PARTITION = 'email';
const SESSION_PARTITION = 'session';
const SETTLE_ATTEMPTS = 3;

/** From now on every other endpoint answers 401 for this account. */
async function markDeleting(deps: Deps, accountId: string): Promise<void> {
  for (let round = 0; round < SETTLE_ATTEMPTS; round += 1) {
    const row = await deps.store.get('accounts', ACCOUNT_PARTITION, accountId);
    if (!row || row.deleting === true) return;
    try {
      await deps.store.write('accounts', { kind: 'replace', entity: { ...row, deleting: true } });
      return;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw new Error('Could not mark the account');
}

/** Removes the email row only while it still points to this account: a newer sign-in may have claimed the email. */
async function dropEmailLink(deps: Deps, accountId: string, email: string): Promise<void> {
  const key = emailKey(email);
  for (let round = 0; round < SETTLE_ATTEMPTS; round += 1) {
    const link = await deps.store.get('accounts', EMAIL_PARTITION, key);
    if (!link || link.accountId !== accountId) return;
    try {
      await deps.store.write('accounts', { kind: 'delete', entity: { partition: EMAIL_PARTITION, row: key, ...(link.etag !== undefined ? { etag: link.etag } : {}) } });
      return;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw new Error('Could not release the email');
}

export async function deleteAccount(deps: Deps, request: HttpRequest): Promise<HttpResponseInit> {
  const blocked = checkOrigin(request, deps.baseUrl);
  if (blocked) return blocked;
  const signedIn = await requireOwnAccount(deps, request, { allowDeleting: true });
  if (!signedIn.ok) return signedIn.response;
  const { account, tokenHash } = signedIn.value;

  const started = deps.now().getTime();
  await markDeleting(deps, account.accountId);
  const finished = await deleteAllItems(deps, account.accountId, () => deps.now().getTime() - started >= DELETE_BUDGET_MS);
  if (!finished) return json(200, { done: false });
  await dropEmailLink(deps, account.accountId, account.email);
  await deps.store.write('accounts', { kind: 'delete', entity: { partition: ACCOUNT_PARTITION, row: account.accountId } });
  await deps.store.write('sessions', { kind: 'delete', entity: { partition: SESSION_PARTITION, row: tokenHash } });
  const response = json(200, { done: true });
  response.cookies = [clearedSessionCookie()];
  return response;
}

app.http('accountDelete', { methods: ['POST'], authLevel: 'anonymous', route: 'account/delete', handler: withDeps(deleteAccount) });
