// The signed-in account and the link between this device's rows and an account, both kept in
// the settings table. The session itself lives in an HttpOnly cookie and is never stored here.

import type { AccountInfo } from '../domain/api';
import { db } from '../data/db';

const ACCOUNT_KEY = 'account';
const LINKED_ID_KEY = 'linkedAccountId';
const LINKED_EMAIL_KEY = 'linkedEmail';
const POSITION_KEY = 'pullPosition';

/** The account this device's rows are in step with. */
export interface LinkInfo {
  accountId: string;
  email: string;
}

export type LinkCheck = 'linked' | 'unlinked' | 'other-account';

function isAccountInfo(value: unknown): value is AccountInfo {
  const v = value as Partial<AccountInfo> | null;
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.accountId === 'string' &&
    typeof v.email === 'string' &&
    typeof v.sessionEndsAt === 'string'
  );
}

export async function loadAccount(): Promise<AccountInfo | null> {
  const row = await db.settings.get(ACCOUNT_KEY);
  return isAccountInfo(row?.value) ? row.value : null;
}

export async function saveSignedIn(info: AccountInfo): Promise<void> {
  await db.settings.put({ key: ACCOUNT_KEY, value: { accountId: info.accountId, email: info.email, sessionEndsAt: info.sessionEndsAt } });
}

/** Forgets the signed-in account only; the link and the pull position stay. */
export async function signOutLocally(): Promise<void> {
  await db.settings.delete(ACCOUNT_KEY);
}

export async function loadLink(): Promise<LinkInfo | null> {
  const [id, email] = await db.settings.bulkGet([LINKED_ID_KEY, LINKED_EMAIL_KEY]);
  if (typeof id?.value !== 'string') return null;
  return { accountId: id.value, email: typeof email?.value === 'string' ? email.value : '' };
}

/** The `seq` of the last page applied from the linked account (0 when none). */
export async function loadPullPosition(): Promise<number> {
  const row = await db.settings.get(POSITION_KEY);
  return typeof row?.value === 'number' && Number.isFinite(row.value) ? row.value : 0;
}

/** Saves the link, and the pull position when `info.since` is given, in one write. */
export async function saveLink(info: LinkInfo & { since?: number }): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    await db.settings.bulkPut([
      { key: LINKED_ID_KEY, value: info.accountId },
      { key: LINKED_EMAIL_KEY, value: info.email },
      ...(info.since !== undefined ? [{ key: POSITION_KEY, value: info.since }] : []),
    ]);
  });
}

/** Clears the link and the pull position. */
export async function unlink(): Promise<void> {
  await db.settings.bulkDelete([LINKED_ID_KEY, LINKED_EMAIL_KEY, POSITION_KEY]);
}

/**
 * Ends a first sync: saves the link and the position only while `info` is still the stored
 * signed-in account. Returns false (and saves nothing) when the account changed meanwhile.
 */
export async function completeFirstSync(info: AccountInfo, since: number): Promise<boolean> {
  return db.transaction('rw', db.settings, async () => {
    const stored = await db.settings.get(ACCOUNT_KEY);
    if (!isAccountInfo(stored?.value) || stored.value.accountId !== info.accountId) return false;
    await db.settings.bulkPut([
      { key: POSITION_KEY, value: since },
      { key: LINKED_ID_KEY, value: info.accountId },
      { key: LINKED_EMAIL_KEY, value: info.email },
    ]);
    return true;
  });
}

/**
 * Saves the pull position only while `accountId` is both the stored signed-in account and
 * the linked one. Returns false when it saved nothing.
 */
export async function savePullPosition(accountId: string, since: number): Promise<boolean> {
  return db.transaction('rw', db.settings, async () => {
    const [stored, linked] = await db.settings.bulkGet([ACCOUNT_KEY, LINKED_ID_KEY]);
    if (!isAccountInfo(stored?.value) || stored.value.accountId !== accountId || linked?.value !== accountId) return false;
    await db.settings.put({ key: POSITION_KEY, value: since });
    return true;
  });
}

/**
 * Compares the account just signed in with the link. A stale link (the device holds no words
 * or stories, or the same email now has a new account) is cleared first.
 */
export async function checkLink(info: AccountInfo): Promise<LinkCheck> {
  const link = await loadLink();
  if (link === null) return 'unlinked';
  if (link.accountId === info.accountId) return 'linked';
  const holdsData = (await db.words.count()) > 0 || (await db.stories.count()) > 0;
  if (!holdsData || link.email.toLowerCase() === info.email.toLowerCase()) {
    await unlink();
    return 'unlinked';
  }
  return 'other-account';
}
