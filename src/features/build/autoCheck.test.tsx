// Checks without a tap on Build words: signed in only, once per word. The Pealim lookup is mocked.

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { ApiError, type ApiClient } from '../../data/apiClient';
import { addLearner, db } from '../../data/db';
import type { AccountInfo, PealimResult } from '../../domain/api';
import { conjugate } from '../../domain/morphology/conjugate';
import { buildNouns } from '../../domain/morphology/nouns';
import { saveLink, saveSignedIn } from '../../state/account';
import { lookupRandom } from '../words/PealimLookup';

const lookUp = vi.hoisted(() => vi.fn<(word: string) => Promise<PealimResult>>());

vi.mock('../../data/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/apiClient')>();
  return { ...actual, api: { ...actual.api, lookUpPealim: (word: string) => lookUp(word) } };
});

const ME: AccountInfo = { accountId: 'acct-me', email: 'me@example.com', sessionEndsAt: '2027-01-01T00:00:00.000Z' };
const PATH = '/build?root=כתב&binyan=hifil';
const realRandom = lookupRandom.next;
const empty = (word: string): PealimResult => ({ word, matches: [], others: [] });

/** A pretend entry that confirms the hif'il of כתב, with an invented meaning. */
function found(word: string): PealimResult {
  const r = conjugate('כתב', 'hifil');
  if (!r.ok) throw new Error('no hifil');
  const hebrew = r.conjugation.forms.infinitive?.hebrew ?? '';
  return { word, matches: [{ hebrew, transliteration: 'x', root: 'כ - ת - ב', partOfSpeech: "Verb – HIF'IL", meaning: 'to test-dictate' }], others: [] };
}

beforeEach(async () => {
  lookupRandom.next = () => 0;
  lookUp.mockReset();
  lookUp.mockImplementation((word) => Promise.resolve(empty(word)));
  await db.delete();
  await db.open();
});

afterEach(() => {
  cleanup();
  lookupRandom.next = realRandom;
  vi.restoreAllMocks();
});

async function appLoaded() {
  await within(await screen.findByRole('banner')).findByText('Me', { selector: 'bdi' });
}

async function signedInAt(path: string) {
  await addLearner('Me');
  await db.outbox.clear();
  await saveLink({ accountId: ME.accountId, email: ME.email, since: 0 });
  await saveSignedIn(ME);
  const client = {
    requestCode: vi.fn(),
    verifyCode: vi.fn(),
    me: vi.fn(async () => ME),
    signOut: vi.fn(),
    push: vi.fn(async () => ({ seq: 0, rejected: [] })),
    pull: vi.fn(async () => ({ changes: [], seq: 0 })),
    deleteAccount: vi.fn(),
    lookUpPealim: vi.fn(),
  } as unknown as ApiClient;
  const user = userEvent.setup();
  render(<App router="memory" account="required" api={client} initialPath={path} />);
  await appLoaded();
  await screen.findByRole('list', { name: 'Binyan' });
  return user;
}

const openStatus = () => within(document.querySelector('.conjugation .word-status') as HTMLElement);
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
/** A run shows Stop at once, while its request still waits for the gap between lookups. */
const noRun = () => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
const binyanButton = (name: string) => within(screen.getByRole('list', { name: 'Binyan' })).getByRole('button', { name: new RegExp(`^${name}`) });

describe('checks without a tap', () => {
  it('checks the open verb once and shows its meaning on the button, the header and the forms', async () => {
    lookUp.mockImplementation((word) => Promise.resolve(found(word)));
    await signedInAt(PATH);
    await waitFor(() => expect(document.querySelector('.open-verb-english')?.textContent).toBe('to test-dictate'));
    expect(binyanButton("Hif'il").textContent).toContain('to test-dictate');
    expect(screen.getAllByText('I test-dictated').length).toBeGreaterThan(0);
    await settle();
    expect(lookUp).toHaveBeenCalledTimes(1);
  });

  it('does not send a failed word again, also after leaving and returning to it', async () => {
    lookUp.mockRejectedValue(new ApiError(502, 'server-error'));
    const user = await signedInAt(PATH);
    await waitFor(() => expect(openStatus().getByRole('button', { name: 'Check on Pealim' })).toBeTruthy());
    await user.click(binyanButton("Pa'al"));
    await user.click(binyanButton("Hif'il"));
    await settle();
    noRun();
    expect(lookUp).toHaveBeenCalledTimes(1);
  });

  it('stays stopped after a stop message, even once a tap has cleared it', async () => {
    lookUp.mockRejectedValue(new ApiError(502, 'pealim-refused'));
    const user = await signedInAt(PATH);
    expect(await screen.findByText(/Pealim refused the request/)).toBeTruthy();
    lookUp.mockReset();
    lookUp.mockImplementation((word) => Promise.resolve(empty(word)));
    await user.click(openStatus().getByRole('button', { name: 'Check on Pealim' }));
    await waitFor(() => expect(screen.queryByText(/Pealim refused/)).toBeNull());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());
    const sent = lookUp.mock.calls.length;
    await user.click(binyanButton("Pu'al"));
    await settle();
    noRun();
    expect(lookUp).toHaveBeenCalledTimes(sent);
  });

  it('does not send words again that Stop cleared', async () => {
    const user = await signedInAt('/build?root=כתב&binyan=paal');
    await user.click(screen.getByRole('tab', { name: 'Nouns' }));
    await user.click(await screen.findByRole('button', { name: 'Stop' }));
    await waitFor(noRun);
    const sent = lookUp.mock.calls.length;
    await settle();
    noRun();
    expect(lookUp).toHaveBeenCalledTimes(sent);
  });

  it('sends nothing while the browser is offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await signedInAt(PATH);
    await settle();
    expect(lookUp).not.toHaveBeenCalled();
  });

  it('checks the built nouns when the Nouns tab opens, and shows a found meaning on the row', async () => {
    const candidate = buildNouns('כתב').candidates.find((c) => c.singular && c.pattern.kind !== 'adjective');
    if (!candidate) throw new Error('no noun');
    lookUp.mockImplementation((word) =>
      Promise.resolve({
        word,
        matches: [{ hebrew: candidate.singular, transliteration: 'x', root: 'כ - ת - ב', partOfSpeech: 'Noun', meaning: 'test-thing' }],
        others: [],
      }),
    );
    const user = await signedInAt('/build?root=כתב');
    await settle();
    expect(lookUp).not.toHaveBeenCalled();
    await user.click(screen.getByRole('tab', { name: 'Nouns' }));
    await waitFor(() => expect(Array.from(document.querySelectorAll('.noun-head .seed-english'), (e) => e.textContent)).toContain('test-thing'), {
      timeout: 20000,
    });
  }, 30000);

  it('sends nothing without a tap when accounts are off', async () => {
    lookUp.mockImplementation((word) => Promise.resolve(found(word)));
    render(<App router="memory" initialPath={PATH} />);
    await appLoaded();
    await screen.findByRole('list', { name: 'Binyan' });
    await settle();
    expect(lookUp).not.toHaveBeenCalled();
  });
});
