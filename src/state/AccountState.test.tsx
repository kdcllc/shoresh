import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { ApiClient } from '../data/apiClient';
import { addLearner, addWord, db, setSetting } from '../data/db';
import type { AccountInfo, SyncChange } from '../domain/api';
import { saveLink, saveSignedIn } from './account';
import { deviceHoldsWords, FIRST_SYNC_OWNER_KEY, saveCopies, useAccount } from './AccountState';

const A: AccountInfo = { accountId: 'acct-a', email: 'a@example.com', sessionEndsAt: '2027-01-01T00:00:00.000Z' };
const SEFER = 'סֵפֶר';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Probe() {
  const { mode, gate, account, engine, holdsWords } = useAccount();
  return <p>{`${mode} ${gate.kind} ${account === null} ${engine === null} ${holdsWords}`}</p>;
}

describe('useAccount without a provider', () => {
  it('reports accounts off, the app ready and no engine', () => {
    render(<Probe />);
    expect(screen.getByText('off ready true true false')).toBeInTheDocument();
  });
});

describe('saving a copy', () => {
  function captureDownloads() {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download.replace(/\d{4}-\d{2}-\d{2}/, 'DATE'));
    });
    return names;
  }

  it('writes one file for each learner with words, numbers equal names and skips an empty learner', async () => {
    const names = captureDownloads();
    const one = await addLearner('Dana');
    const two = await addLearner('Dana');
    await addLearner('Empty');
    await addWord(one.id, { hebrew: SEFER, english: 'book', partOfSpeech: 'noun', tags: [] });
    await addWord(two.id, { hebrew: SEFER, english: 'book', partOfSpeech: 'noun', tags: [] });

    expect(await deviceHoldsWords()).toBe(true);
    expect(await saveCopies()).toBe(2);
    expect(names.sort()).toEqual(['shoresh-Dana-DATE (2).json', 'shoresh-Dana-DATE.json']);
  });

  it('writes nothing for a device with no words', async () => {
    const names = captureDownloads();
    await addLearner('Me');
    expect(await deviceHoldsWords()).toBe(false);
    expect(await saveCopies()).toBe(0);
    expect(names).toEqual([]);
  });
});

describe('rows applied by a sync', () => {
  it('reload the app state, and the active learner moves on when it is gone', async () => {
    const me = await addLearner('Me');
    const dana = await addLearner('Dana');
    // Two learners made in the same millisecond share a creation time: fix the order and the active one.
    await db.learners.update(me.id, { createdAt: '2026-01-01T00:00:00.000Z' });
    await db.learners.update(dana.id, { createdAt: '2026-02-01T00:00:00.000Z' });
    await setSetting('activeLearnerId', me.id);
    await addWord(dana.id, { hebrew: SEFER, english: 'book', partOfSpeech: 'noun', tags: [] });
    await db.outbox.clear();
    await saveSignedIn(A);
    await saveLink({ accountId: A.accountId, email: A.email, since: 0 });

    let changes: SyncChange[] = [];
    const api = {
      requestCode: vi.fn(),
      verifyCode: vi.fn(),
      me: vi.fn(),
      signOut: vi.fn(),
      push: vi.fn(async () => ({ seq: 0, rejected: [] })),
      pull: vi.fn(async () => ({ changes, seq: 1 })),
      deleteAccount: vi.fn(),
      lookUpPealim: vi.fn(),
    } as unknown as ApiClient;

    render(<App router="memory" account="required" api={api} />);
    const banner = await screen.findByRole('banner');
    await within(banner).findByText('Me', { selector: 'bdi' });
    await waitFor(() => expect(api.pull).toHaveBeenCalled());

    // The account removed "Me": the next sync deletes it here, and the header follows.
    changes = [{ table: 'learners', id: me.id, changedAt: '2026-12-10T00:00:00.000Z', row: null }];
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await within(banner).findByText('Dana', { selector: 'bdi' });
    expect(within(banner).queryByText('Me', { selector: 'bdi' })).not.toBeInTheDocument();
  });
});

describe('the chosen learner and what the learner is told', () => {
  const LATER = '2026-12-10T00:00:00.000Z';

  async function twoLearners() {
    const me = await addLearner('Me');
    const dana = await addLearner('Dana');
    await db.learners.update(me.id, { createdAt: '2026-01-01T00:00:00.000Z' });
    await db.learners.update(dana.id, { createdAt: '2026-02-01T00:00:00.000Z' });
    await setSetting('activeLearnerId', me.id);
    await addWord(dana.id, { hebrew: SEFER, english: 'book', partOfSpeech: 'noun', tags: [] });
    await db.outbox.clear();
    await saveSignedIn(A);
    await saveLink({ accountId: A.accountId, email: A.email, since: 0 });
    return { me: (await db.learners.get(me.id))!, dana };
  }

  function apiWith(server: { changes: SyncChange[] }) {
    return {
      requestCode: vi.fn(),
      verifyCode: vi.fn(),
      me: vi.fn(),
      signOut: vi.fn(),
      push: vi.fn(async () => ({ seq: 0, rejected: [] })),
      pull: vi.fn(async () => ({ changes: server.changes, seq: 1 })),
      deleteAccount: vi.fn(),
      lookUpPealim: vi.fn(),
    } as unknown as ApiClient;
  }

  async function syncWith(server: { changes: SyncChange[] }, changes: SyncChange[]) {
    server.changes = changes;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
  }

  const toast = () => document.querySelector('.toast');

  it('goes back to the chosen learner when a later sync puts it back, and says only where the learner is', async () => {
    const { me } = await twoLearners();
    const server = { changes: [] as SyncChange[] };
    const api = apiWith(server);
    render(<App router="memory" account="required" api={api} />);
    const banner = await screen.findByRole('banner');
    await within(banner).findByText('Me', { selector: 'bdi' });
    await waitFor(() => expect(api.pull).toHaveBeenCalled());

    await syncWith(server, [{ table: 'learners', id: me.id, changedAt: LATER, row: null }]);
    await within(banner).findByText('Dana', { selector: 'bdi' });
    await waitFor(() => expect(toast()).toHaveTextContent(/^You are now in Dana\.$/));

    await syncWith(server, [{ table: 'learners', id: me.id, changedAt: LATER, row: { ...me } }]);
    await within(banner).findByText('Me', { selector: 'bdi' });
    expect(within(banner).queryByText('Dana', { selector: 'bdi' })).not.toBeInTheDocument();
    await waitFor(() => expect(toast()).toHaveTextContent(/^You are now in Me\.$/));
  });

  it('says the new name when another device renamed the learner in use', async () => {
    const { me } = await twoLearners();
    const server = { changes: [] as SyncChange[] };
    const api = apiWith(server);
    render(<App router="memory" account="required" api={api} />);
    const banner = await screen.findByRole('banner');
    await within(banner).findByText('Me', { selector: 'bdi' });
    await waitFor(() => expect(api.pull).toHaveBeenCalled());

    await syncWith(server, [{ table: 'learners', id: me.id, changedAt: LATER, row: { ...me, name: 'Mia' } }]);
    await within(banner).findByText('Mia', { selector: 'bdi' });
    await waitFor(() => expect(toast()).toHaveTextContent(/^This learner is now called Mia\.$/));
  });
});

describe('a start with an unfinished first sync and no owner recorded', () => {
  it('records the owner before anything is pulled', async () => {
    const me = await addLearner('Me');
    await addWord(me.id, { hebrew: SEFER, english: 'book', partOfSpeech: 'noun', tags: [] });
    await saveSignedIn(A); // signed in, no link, no owner: the first sync was cut off before the record
    expect(await db.settings.get(FIRST_SYNC_OWNER_KEY)).toBeUndefined();
    const owners: unknown[] = [];
    const api = {
      requestCode: vi.fn(),
      verifyCode: vi.fn(),
      me: vi.fn(),
      signOut: vi.fn(),
      push: vi.fn(async () => ({ seq: 0, rejected: [] })),
      pull: vi.fn(async () => {
        owners.push((await db.settings.get(FIRST_SYNC_OWNER_KEY))?.value);
        return { changes: [], seq: 0 };
      }),
      deleteAccount: vi.fn(),
      lookUpPealim: vi.fn(),
    } as unknown as ApiClient;
    render(<App router="memory" account="required" api={api} />);
    await screen.findByRole('banner');
    expect(owners[0]).toEqual({ accountId: A.accountId, email: A.email });
    expect(await db.settings.get(FIRST_SYNC_OWNER_KEY)).toBeUndefined(); // cleared once it finished
  });
});
