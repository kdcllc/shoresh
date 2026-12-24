// The English on Build words: the line under each form, and what the checks without a tap bring.
// The Pealim lookup is mocked and every meaning in it is invented.

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { ApiError, type ApiClient } from '../../data/apiClient';
import { addLearner, db } from '../../data/db';
import type { AccountInfo, PealimEntry, PealimResult } from '../../domain/api';
import { conjugate } from '../../domain/morphology/conjugate';
import { buildNouns } from '../../domain/morphology/nouns';
import { nounQueries, verbQueries } from '../../domain/morphology/pealimMatch';
import type { FormSlot } from '../../domain/morphology/types';
import { BINYANIM } from '../../domain/roots';
import type { Binyan } from '../../domain/types';
import { saveLink, saveSignedIn } from '../../state/account';
import { lookupRandom } from '../words/PealimLookup';

const lookUp = vi.hoisted(() => vi.fn<(word: string) => Promise<PealimResult>>());

vi.mock('../../data/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/apiClient')>();
  return { ...actual, api: { ...actual.api, lookUpPealim: (word: string) => lookUp(word) } };
});

const ME: AccountInfo = { accountId: 'acct-me', email: 'me@example.com', sessionEndsAt: '2027-01-01T00:00:00.000Z' };
const DAILY_LIMIT = 'You have looked up as many words as one account can today. Try again tomorrow.';
const VERB_MEANING = 'to zorble';
const NOUN_MEANING = 'zimble';
const realRandom = lookupRandom.next;
const empty = (word: string): PealimResult => ({ word, matches: [], others: [] });

/** Pretend entries for every verb and noun of a root, keyed by the first search of each word. */
function matching(...roots: string[]): (word: string) => Promise<PealimResult> {
  const answers = new Map<string, PealimEntry[]>();
  const add = (query: string | undefined, entry: PealimEntry) => {
    if (query) answers.set(query, [...(answers.get(query) ?? []), entry]);
  };
  for (const root of roots) {
    const shown = Array.from(root).join(' - ');
    for (const { id, name } of BINYANIM) {
      const r = conjugate(root, id);
      if (!r.ok) continue;
      const hebrew = (r.conjugation.forms.infinitive ?? r.conjugation.forms.past3ms)?.hebrew ?? '';
      add(verbQueries(r.conjugation)[0], { hebrew, transliteration: 'x', root: shown, partOfSpeech: `Verb – ${name}`, meaning: VERB_MEANING });
    }
    for (const c of buildNouns(root).candidates) {
      add(nounQueries(c)[0], { hebrew: c.singular, transliteration: 'x', root: shown, partOfSpeech: 'Noun', meaning: NOUN_MEANING });
    }
  }
  return (word) => Promise.resolve({ word, matches: answers.get(word) ?? [], others: [] });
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
  vi.useRealTimers();
  lookupRandom.next = realRandom;
  vi.restoreAllMocks();
});

async function appLoaded() {
  await within(await screen.findByRole('banner')).findByText('Me', { selector: 'bdi' });
}

const newUser = () => userEvent.setup({ advanceTimers: (ms) => (vi.isFakeTimers() ? vi.advanceTimersByTime(ms) : undefined) });

/** Accounts off: nothing is checked without a tap. */
async function modeOffAt(path: string) {
  const user = newUser();
  render(<App router="memory" initialPath={path} />);
  await appLoaded();
  await screen.findByRole('list', { name: 'Binyan' });
  return user;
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
  const user = newUser();
  render(<App router="memory" account="required" api={client} initialPath={path} />);
  await appLoaded();
  await screen.findByRole('list', { name: 'Binyan' });
  return user;
}

type User = ReturnType<typeof newUser>;

const page = () => within(document.querySelector('.build-page') as HTMLElement);
const openStatus = () => within(document.querySelector('.conjugation .word-status') as HTMLElement);
const openEnglish = () => document.querySelector('.open-verb-english')?.textContent;
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
/** A run shows Stop at once, also while its request still waits for the gap between lookups. */
const noRun = () => expect(page().queryByRole('button', { name: 'Stop' })).toBeNull();
const runEnded = () => waitFor(noRun, { timeout: 5000 });
const calls = (n: number) => waitFor(() => expect(lookUp).toHaveBeenCalledTimes(n), { timeout: 5000 });
const pick = (user: User, name: string) =>
  user.click(within(page().getByRole('list', { name: 'Binyan' })).getByRole('button', { name: new RegExp(`^${name}`) }));

const hebrewOf = (binyan: Binyan, slot: FormSlot) => {
  const r = conjugate('כתב', binyan);
  const hebrew = r.ok ? r.conjugation.forms[slot]?.hebrew : undefined;
  if (!hebrew) throw new Error(`no ${binyan} ${slot}`);
  return hebrew;
};

/** The English lines of one tense group, in the order on screen. */
const linesOf = (region: string) =>
  Array.from(page().getByRole('region', { name: region }).querySelectorAll('.form-english'), (e) => e.textContent);

describe('the English line under each form', () => {
  it.each([
    ['past1s', 'Past', 'I', 'I wrote'],
    ['future3fs', 'Future', 'she', 'she will write'],
    ['presentMs', 'Present', 'he, I, you (m.)', 'writes / write'],
    ['imperativeMs', 'Commands (imperative)', 'you (m.)', 'write!'],
  ] as const)('shows %s outside its button, which is named by the Hebrew alone', async (slot, region, who, english) => {
    await modeOffAt('/build?root=כתב');
    const group = within(page().getByRole('region', { name: region }));
    // Two slots can be spelled alike ("you will" and "she will"): the row is told apart by who it is for.
    const item = group.getByText(who, { selector: '.form-who' }).closest('li') as HTMLElement;
    const button = within(item).getByRole('button', { name: hebrewOf('paal', slot) });
    expect(item.querySelector('.form-english')?.textContent).toBe(english);
    expect(button.textContent).not.toContain(english);
  });

  it('gives the hidden formal forms no English until Show formal forms is on', async () => {
    const user = await modeOffAt('/build?root=כתב');
    const future = ['I will write', 'you will write', 'you will write', 'he will write', 'she will write', 'we will write', 'you will write', 'they will write'];
    expect(linesOf('Future')).toEqual(future);
    expect(linesOf('Commands (imperative)')).toEqual(['write!', 'write!', 'write!']);
    await user.click(page().getByRole('checkbox', { name: 'Show formal forms' }));
    expect(linesOf('Future')).toEqual([...future, 'you will write', 'they will write']);
    expect(linesOf('Commands (imperative)')).toEqual(['write!', 'write!', 'write!', 'write!']);
  });

  it('sends nothing and writes no English for an unconfirmed verb when accounts are off', async () => {
    lookUp.mockImplementation(matching('כתב'));
    const user = await modeOffAt('/build?root=כתב');
    expect(document.querySelectorAll('.form-english').length).toBeGreaterThan(0);
    await pick(user, "Nif'al");
    await waitFor(() => expect(openStatus().queryByText('Built-in word')).toBeNull());
    expect(page().getByRole('region', { name: 'Past' })).toBeTruthy();
    expect(document.querySelector('.form-english')).toBeNull();
    await user.click(page().getByRole('tab', { name: 'Nouns' }));
    await settle();
    noRun();
    expect(lookUp).not.toHaveBeenCalled();
  });
});

describe('checks without a tap', () => {
  it('sends one lookup per unchecked word, and shows a noun meaning on its row and forms', async () => {
    // How many built nouns await a check, counted on the screen that checks nothing.
    const off = await modeOffAt('/build?root=כתב');
    await off.click(page().getByRole('tab', { name: 'Nouns' }));
    const nounCount = within(page().getByRole('tabpanel', { name: 'Nouns' })).getAllByRole('button', { name: 'Check on Pealim' }).length;
    expect(nounCount).toBeGreaterThan(1);
    expect(lookUp).not.toHaveBeenCalled();
    cleanup();
    await db.delete();
    await db.open();

    lookUp.mockImplementation(matching('כתב'));
    const user = await signedInAt('/build?root=כתב&binyan=hifil');
    await waitFor(() => expect(openEnglish()).toBe(VERB_MEANING));
    await runEnded();
    expect(lookUp).toHaveBeenCalledTimes(1);
    await pick(user, "Nif'al");
    await calls(2);
    await waitFor(() => expect(openEnglish()).toBe(VERB_MEANING));
    await runEnded();
    await pick(user, "Hif'il");
    await settle();
    noRun();
    expect(lookUp).toHaveBeenCalledTimes(2);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    await user.click(page().getByRole('tab', { name: 'Nouns' }));
    for (let i = 0; i <= nounCount; i += 1) await act(() => vi.advanceTimersByTimeAsync(1100));
    noRun();
    expect(lookUp).toHaveBeenCalledTimes(2 + nounCount);
    vi.useRealTimers();

    const panel = within(page().getByRole('tabpanel', { name: 'Nouns' }));
    const card = within(panel.getByRole('list', { name: 'Possible words' }))
      .getAllByRole('listitem')
      .find((li) => li.querySelector('.forms-button') && li.querySelector('.noun-head .seed-english')) as HTMLElement;
    expect(card.querySelector('.noun-head .seed-english')?.textContent).toBe('zimble');
    expect(within(card).queryByText('zimble of', { selector: '.form-who' })).toBeNull();
    await user.click(card.querySelector('.forms-button') as HTMLElement);
    expect(within(card).getAllByText('zimble of', { selector: '.form-who' }).length).toBeGreaterThan(0);
    expect(within(card).getAllByText('my zimble', { selector: '.form-who' }).length).toBeGreaterThan(0);
  }, 30000);

  it('does not retry a failed word on reopening it, and retries it on a tap', async () => {
    lookUp.mockRejectedValue(new ApiError(502, 'server-error'));
    const user = await signedInAt('/build?root=כתב&binyan=hifil');
    await calls(1);
    await runEnded();
    lookUp.mockImplementation(matching('כתב'));
    await pick(user, "Pa'al");
    await pick(user, "Hif'il");
    await settle();
    noRun();
    expect(lookUp).toHaveBeenCalledTimes(1);
    expect(openEnglish()).toBeUndefined();
    await user.click(openStatus().getByRole('button', { name: 'Check on Pealim' }));
    await waitFor(() => expect(openEnglish()).toBe(VERB_MEANING), { timeout: 5000 });
    expect(lookUp).toHaveBeenCalledTimes(2);
  });

  it('stays stopped after the daily limit, also after a tap that succeeds', async () => {
    lookUp.mockRejectedValue(new ApiError(429, 'too-many', 3600));
    const user = await signedInAt('/build?root=כתב&binyan=hifil');
    await page().findByText(DAILY_LIMIT);
    await runEnded();
    expect(page().getAllByText(DAILY_LIMIT)).toHaveLength(1);
    lookUp.mockImplementation(matching('כתב'));
    await pick(user, "Nif'al");
    await settle();
    noRun();
    expect(lookUp).toHaveBeenCalledTimes(1);

    await user.click(openStatus().getByRole('button', { name: 'Check on Pealim' }));
    await waitFor(() => expect(openEnglish()).toBe(VERB_MEANING), { timeout: 5000 });
    await runEnded();
    expect(page().queryByText(DAILY_LIMIT)).toBeNull();
    expect(lookUp).toHaveBeenCalledTimes(2);
    await pick(user, "Pu'al");
    await settle();
    noRun();
    expect(lookUp).toHaveBeenCalledTimes(2);
  });

  it('sends nothing without a tap while the browser is offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const user = await signedInAt('/build?root=כתב&binyan=hifil');
    await settle();
    noRun();
    expect(lookUp).not.toHaveBeenCalled();
    await user.click(openStatus().getByRole('button', { name: 'Check on Pealim' }));
    await calls(1);
    await runEnded();
  });

  it('checks the open verb of a new root once, also after a stop on the old root', async () => {
    lookUp.mockRejectedValue(new ApiError(429, 'too-many', 3600));
    const user = await signedInAt('/build?root=כתב&binyan=hifil');
    await page().findByText(DAILY_LIMIT);
    await runEnded();
    lookUp.mockImplementation(matching('פקד'));
    const field = page().getByRole('textbox', { name: 'Root' });
    await user.clear(field);
    await user.type(field, 'פקד');
    await user.click(page().getByRole('button', { name: 'Build' }));
    await calls(2);
    await waitFor(() => expect(openEnglish()).toBe(VERB_MEANING));
    await runEnded();
    await settle();
    noRun();
    expect(lookUp).toHaveBeenCalledTimes(2);
  });
});
