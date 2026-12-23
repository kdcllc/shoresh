// Sign-in codes, accounts and sessions. Nothing here logs, and nothing stores an email (except the account row),
// a code or a session token in clear.
//
// Row layout (tables from ports.ts):
//   codes    partition 'code'    row emailKey(email)  { salt, hash, expiresAt, attempts }
//   accounts partition 'account' row accountId        { email, createdAt, lastActiveOn?, deleting? }   (lastActiveOn: the UTC day YYYY-MM-DD of the last signed-in request; deleting: true while the account is being removed)
//   accounts partition 'email'   row emailKey(email)  { accountId }
//   sessions partition 'session' row sha256(token)    { accountId, createdAt, endsAt }
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { HttpRequest, HttpResponseInit } from '@azure/functions';
import { CODE_LENGTH, type AccountInfo } from '../../../src/domain/api';
import { fail, readCookie, SESSION_COOKIE } from './http';
import { hashKey } from './limits';
import { ConflictError, type Deps, type Entity } from './ports';

export const CODE_TTL_MS = 10 * 60_000;
export const CODE_MAX_ATTEMPTS = 5;
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
export const MAX_COUNT_RETRIES = 25;
export const MAX_ACCOUNT_RETRIES = 5;

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Limits of POST /api/auth/request. `scope` says what the key holds; the first limit that is full refuses. */
export const REQUEST_LIMITS = {
  perEmail15Minutes: { max: 3, windowSeconds: 15 * MINUTE },
  perEmailDay: { max: 10, windowSeconds: DAY },
  perAddressHour: { max: 20, windowSeconds: HOUR },
  totalHour: { max: 60, windowSeconds: HOUR },
  totalDay: { max: 300, windowSeconds: DAY },
} as const;

const CODE_PARTITION = 'code';
const ACCOUNT_PARTITION = 'account';
const EMAIL_PARTITION = 'email';
const SESSION_PARTITION = 'session';

/** The hashed key of an email, used as the row key of its code row and of its email-to-account row. */
export function emailKey(email: string): string {
  return hashKey(`email:${email}`);
}

function saltedHash(salt: string, code: string): string {
  return hashKey(`${salt}:${code}`);
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Stores a new code for the email (replacing any earlier one) and returns it. */
export async function issueCode(deps: Deps, email: string): Promise<string> {
  const code = String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
  const salt = randomBytes(16).toString('hex');
  await deps.store.write('codes', {
    kind: 'upsert',
    entity: { partition: CODE_PARTITION, row: emailKey(email), salt, hash: saltedHash(salt, code), expiresAt: deps.now().getTime() + CODE_TTL_MS, attempts: 0 },
  });
  return code;
}

/** Deletes the code row only while it still holds `code`, so a newer code is never removed. */
export async function dropCode(deps: Deps, email: string, code: string): Promise<void> {
  const row = await deps.store.get('codes', CODE_PARTITION, emailKey(email));
  if (!row || typeof row.salt !== 'string' || typeof row.hash !== 'string' || !sameHash(saltedHash(row.salt, code), row.hash)) return;
  await deleteIfUnchanged(deps, row);
}

export type CodeCheck = 'ok' | 'wrong' | 'expired' | 'busy';

/**
 * Counts the attempt first (an etag write, so parallel guesses cannot exceed the maximum), then compares.
 * A right code is used up by deleting the row with the etag it was read with: only one caller can win.
 */
export async function checkCode(deps: Deps, email: string, code: string): Promise<CodeCheck> {
  const row = emailKey(email);
  for (let round = 0; round < MAX_COUNT_RETRIES; round += 1) {
    const current = await deps.store.get('codes', CODE_PARTITION, row);
    if (!current || typeof current.salt !== 'string' || typeof current.hash !== 'string' || typeof current.expiresAt !== 'number') return 'expired';
    if (deps.now().getTime() >= current.expiresAt) {
      await deleteIfUnchanged(deps, current);
      return 'expired';
    }
    const attempts = typeof current.attempts === 'number' ? current.attempts : 0;
    if (attempts >= CODE_MAX_ATTEMPTS) return 'expired';
    try {
      await deps.store.write('codes', { kind: 'replace', entity: { ...current, attempts: attempts + 1 } });
    } catch (error) {
      if (error instanceof ConflictError) continue;
      throw error;
    }
    if (!sameHash(saltedHash(current.salt, code), current.hash)) return 'wrong';
    const fresh = await deps.store.get('codes', CODE_PARTITION, row);
    if (!fresh || fresh.salt !== current.salt || fresh.hash !== current.hash) return 'expired';
    try {
      await deps.store.write('codes', { kind: 'delete', entity: { partition: CODE_PARTITION, row, ...(fresh.etag !== undefined ? { etag: fresh.etag } : {}) } });
    } catch (error) {
      if (error instanceof ConflictError) return 'expired';
      throw error;
    }
    return 'ok';
  }
  return 'busy';
}

async function deleteIfUnchanged(deps: Deps, entity: Entity): Promise<void> {
  try {
    await deps.store.write('codes', { kind: 'delete', entity: { partition: entity.partition, row: entity.row, ...(entity.etag !== undefined ? { etag: entity.etag } : {}) } });
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
  }
}

/** The UTC day of a time, YYYY-MM-DD. */
function utcDay(time: Date): string {
  return time.toISOString().slice(0, 10);
}

export interface AccountRecord { accountId: string; email: string; deleting: boolean }

function toRecord(entity: Entity): AccountRecord | undefined {
  if (typeof entity.email !== 'string') return undefined;
  return { accountId: entity.row, email: entity.email, deleting: entity.deleting === true };
}

/** The account of an email, created on the first sign-in. Concurrent first sign-ins end up with one account. */
export async function findOrCreateAccount(deps: Deps, email: string): Promise<AccountRecord> {
  const key = emailKey(email);
  for (let round = 0; round < MAX_ACCOUNT_RETRIES; round += 1) {
    const link = await deps.store.get('accounts', EMAIL_PARTITION, key);
    if (link && typeof link.accountId === 'string') {
      const existing = await deps.store.get('accounts', ACCOUNT_PARTITION, link.accountId);
      const record = existing ? toRecord(existing) : undefined;
      if (record && !record.deleting) return record;
    }
    const accountId = randomUUID();
    await deps.store.write('accounts', { kind: 'insert', entity: { partition: ACCOUNT_PARTITION, row: accountId, email, createdAt: deps.now().toISOString(), lastActiveOn: utcDay(deps.now()) } });
    try {
      if (link) {
        await deps.store.write('accounts', { kind: 'replace', entity: { partition: EMAIL_PARTITION, row: key, accountId, ...(link.etag !== undefined ? { etag: link.etag } : {}) } });
      } else {
        await deps.store.write('accounts', { kind: 'insert', entity: { partition: EMAIL_PARTITION, row: key, accountId } });
      }
      return { accountId, email, deleting: false };
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      // Another sign-in got there first: drop the account made for nothing and use theirs.
      await deps.store.write('accounts', { kind: 'delete', entity: { partition: ACCOUNT_PARTITION, row: accountId } });
    }
  }
  throw new Error('Could not settle the account');
}

/** Starts a session of SESSION_TTL_SECONDS. Only the hash of the token is stored; the token is returned for the cookie. */
export async function startSession(deps: Deps, accountId: string): Promise<{ token: string; endsAt: Date }> {
  const token = randomBytes(32).toString('hex');
  const now = deps.now();
  const endsAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000);
  await deps.store.write('sessions', {
    kind: 'insert',
    entity: { partition: SESSION_PARTITION, row: hashKey(token), accountId, createdAt: now.toISOString(), endsAt: endsAt.getTime() },
  });
  return { token, endsAt };
}

export async function endSession(deps: Deps, token: string): Promise<void> {
  await deps.store.write('sessions', { kind: 'delete', entity: { partition: SESSION_PARTITION, row: hashKey(token) } });
}

export interface SignedIn { account: AccountRecord; sessionEndsAt: Date; tokenHash: string }

/** The signed-in account of a request, or the 401 signed-out answer. `allowDeleting` lets the delete endpoint see an account being deleted. */
export async function requireAccount(
  deps: Deps,
  request: HttpRequest,
  options: { allowDeleting?: boolean } = {},
): Promise<{ ok: true; value: SignedIn } | { ok: false; response: HttpResponseInit }> {
  const signedOut = { ok: false as const, response: fail(401, 'signed-out') };
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return signedOut;
  const tokenHash = hashKey(token);
  const session = await deps.store.get('sessions', SESSION_PARTITION, tokenHash);
  if (!session || typeof session.accountId !== 'string' || typeof session.endsAt !== 'number') return signedOut;
  if (deps.now().getTime() >= session.endsAt) {
    await deps.store.write('sessions', { kind: 'delete', entity: { partition: SESSION_PARTITION, row: tokenHash } });
    return signedOut;
  }
  const stored = await deps.store.get('accounts', ACCOUNT_PARTITION, session.accountId);
  const account = stored ? toRecord(stored) : undefined;
  if (!account || (account.deleting && !options.allowDeleting)) return signedOut;
  const today = utcDay(deps.now());
  if (!account.deleting && stored && stored.lastActiveOn !== today) {
    // Best effort: the etag keeps this from reviving a removed row or clearing `deleting`; any failure is ignored.
    try {
      await deps.store.write('accounts', { kind: 'replace', entity: { ...stored, lastActiveOn: today } });
    } catch {
      // The request goes on.
    }
  }
  return { ok: true, value: { account, sessionEndsAt: new Date(session.endsAt), tokenHash } };
}

export function accountInfo(signedIn: SignedIn): AccountInfo {
  return { accountId: signedIn.account.accountId, email: signedIn.account.email, sessionEndsAt: signedIn.sessionEndsAt.toISOString() };
}
