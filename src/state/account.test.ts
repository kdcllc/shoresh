import { beforeEach, describe, expect, it } from 'vitest';
import type { AccountInfo } from '../domain/api';
import { addLearner, addWord, db } from '../data/db';
import {
  checkLink,
  completeFirstSync,
  loadAccount,
  loadLink,
  loadPullPosition,
  saveLink,
  savePullPosition,
  saveSignedIn,
  signOutLocally,
  unlink,
} from './account';

const A: AccountInfo = { accountId: 'acct-a', email: 'a@example.com', sessionEndsAt: '2027-01-01T00:00:00.000Z' };
const B: AccountInfo = { accountId: 'acct-b', email: 'b@example.com', sessionEndsAt: '2027-01-01T00:00:00.000Z' };

async function putWord(): Promise<void> {
  const me = await addLearner('Me');
  await addWord(me.id, { hebrew: 'מֶלֶךְ', english: 'king', partOfSpeech: 'noun', tags: [] });
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('account and link records', () => {
  it('keeps the signed-in account and the link separately', async () => {
    expect(await loadAccount()).toBeNull();
    expect(await loadLink()).toBeNull();
    await saveSignedIn(A);
    await saveLink({ accountId: A.accountId, email: A.email, since: 7 });
    expect(await loadAccount()).toEqual(A);
    expect(await loadLink()).toEqual({ accountId: 'acct-a', email: 'a@example.com' });
    expect(await loadPullPosition()).toBe(7);

    await signOutLocally();
    expect(await loadAccount()).toBeNull();
    expect(await loadLink()).not.toBeNull();
    expect(await loadPullPosition()).toBe(7);

    await unlink();
    expect(await loadLink()).toBeNull();
    expect(await loadPullPosition()).toBe(0);
  });

  it('saves the pull position only for the stored, linked account', async () => {
    await saveSignedIn(A);
    expect(await savePullPosition(A.accountId, 3)).toBe(false); // not linked yet
    await saveLink({ accountId: A.accountId, email: A.email });
    expect(await savePullPosition(A.accountId, 3)).toBe(true);
    expect(await loadPullPosition()).toBe(3);
    await signOutLocally();
    await saveSignedIn(B);
    expect(await savePullPosition(A.accountId, 9)).toBe(false);
    expect(await loadPullPosition()).toBe(3);
  });

  it('completes a first sync only while the account is still the stored one', async () => {
    await saveSignedIn(A);
    expect(await completeFirstSync(B, 4)).toBe(false);
    expect(await loadLink()).toBeNull();
    expect(await completeFirstSync(A, 4)).toBe(true);
    expect(await loadLink()).toEqual({ accountId: 'acct-a', email: 'a@example.com' });
    expect(await loadPullPosition()).toBe(4);
  });
});

describe('checkLink', () => {
  it('says unlinked when there is no link', async () => {
    await putWord();
    expect(await checkLink(A)).toBe('unlinked');
  });

  it('says linked for the same account id', async () => {
    await saveLink({ accountId: A.accountId, email: A.email });
    expect(await checkLink(A)).toBe('linked');
    expect(await loadLink()).not.toBeNull();
  });

  it('says other-account, and keeps the link, for another account on a device with words', async () => {
    await putWord();
    await saveLink({ accountId: A.accountId, email: A.email, since: 5 });
    expect(await checkLink(B)).toBe('other-account');
    expect(await loadLink()).not.toBeNull();
    expect(await loadPullPosition()).toBe(5);
  });

  it('says unlinked and clears the stale link when the device holds no words or stories', async () => {
    await addLearner('Me'); // a learner alone is not data
    await saveLink({ accountId: A.accountId, email: A.email, since: 5 });
    expect(await checkLink(B)).toBe('unlinked');
    expect(await loadLink()).toBeNull();
    expect(await loadPullPosition()).toBe(0);
  });

  it('says unlinked and clears the stale link when the same email has a new account', async () => {
    await putWord();
    await saveLink({ accountId: A.accountId, email: A.email, since: 5 });
    expect(await checkLink({ ...A, accountId: 'acct-new' })).toBe('unlinked');
    expect(await loadLink()).toBeNull();
    expect(await loadPullPosition()).toBe(0);
  });

  it('counts a story as data', async () => {
    const me = await addLearner('Me');
    await db.stories.put({ id: 's', learnerId: me.id, title: 'T', lines: [], wordIds: [], source: 'template', createdAt: '2026-12-14T00:00:00.000Z' });
    await saveLink({ accountId: A.accountId, email: A.email });
    expect(await checkLink(B)).toBe('other-account');
  });
});
