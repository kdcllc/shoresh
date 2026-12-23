import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { ApiError } from '../../data/apiClient';
import { addWord, db, ensureDefaultLearner, listWords } from '../../data/db';
import type { PealimEntry, PealimResult } from '../../domain/api';
import { conjugate } from '../../domain/morphology/conjugate';
import { buildNouns } from '../../domain/morphology/nouns';
import { verbQueries } from '../../domain/morphology/pealimMatch';
import { BINYANIM } from '../../domain/roots';
import { ROOT_FAMILIES, findFamily } from '../../domain/seed';
import { isBusy } from '../../state/busy';
import { lookupRandom } from '../words/PealimLookup';
import { FactNotice } from './FactNotice';

const lookUp = vi.hoisted(() => vi.fn<(word: string) => Promise<PealimResult>>());
const saveNothing = vi.hoisted(() => ({ on: false, fail: false }));
const slowList = vi.hoisted(() => ({ release: null as null | Promise<void> }));

vi.mock('../../data/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/db')>();
  return {
    ...actual,
    listWords: async (...args: Parameters<typeof actual.listWords>) => {
      const gate = slowList.release;
      const words = await actual.listWords(...args);
      if (gate) await gate;
      return words;
    },
  };
});

vi.mock('../../data/importWords', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/importWords')>();
  return { ...actual, saveImport: (...args: Parameters<typeof actual.saveImport>) => {
      if (saveNothing.fail) return Promise.reject(new Error('disk full'));
      return saveNothing.on ? Promise.resolve({ added: 0 }) : actual.saveImport(...args);
    },
  };
});

vi.mock('../../data/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/apiClient')>();
  return { ...actual, api: { ...actual.api, lookUpPealim: (word: string) => lookUp(word) } };
});

const fixtures = import.meta.glob<string>('../../../tests/fixtures/conjugations.tsv', { query: '?raw', import: 'default', eager: true });
const fixture = Object.values(fixtures).join('\n');

const realRandom = lookupRandom.next;
const empty = (word: string): PealimResult => ({ word, matches: [], others: [] });

function verbEntry(hebrew: string, root: string, binyan: string, meaning = 'to build'): PealimEntry {
  return { hebrew, transliteration: 'x', root, partOfSpeech: `Verb – ${binyan}`, meaning };
}

beforeEach(async () => {
  lookupRandom.next = () => 0;
  saveNothing.on = false;
  saveNothing.fail = false;
  slowList.release = null;
  lookUp.mockReset();
  lookUp.mockImplementation((word) => Promise.resolve(empty(word)));
  await db.delete();
  await db.open();
});

afterEach(() => {
  lookupRandom.next = realRandom;
  vi.useRealTimers();
});

async function renderAt(path: string) {
  const user = userEvent.setup({ advanceTimers: (ms) => (vi.isFakeTimers() ? vi.advanceTimersByTime(ms) : undefined) });
  render(<App router="memory" initialPath={path} />);
  await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
  return user;
}

const hifilForm = (root: string) => {
  const r = conjugate(root, 'hifil');
  if (!r.ok) throw new Error('no hifil');
  return r.conjugation;
};

async function pick(user: ReturnType<typeof userEvent.setup>, binyan: string) {
  const list = await screen.findByRole('list', { name: 'Binyan' });
  await user.click(within(list).getByRole('button', { name: new RegExp(`^${binyan}`) }));
}

/** The status of the open verb, above its table. */
const openStatus = () => within(document.querySelector('.conjugation .word-status') as HTMLElement);

describe('the Build words screen', () => {
  it('builds a built-in verb, and a possible one is not confirmed and cannot be added', async () => {
    const user = await renderAt('/build?root=כתב');
    expect((await screen.findAllByText('לִכְתּוֹב')).length).toBeGreaterThan(0);
    expect(openStatus().getByText('Built-in word')).toBeTruthy();
    expect(screen.getByText('Built-in verb. These forms are built by rule.')).toBeTruthy();
    await pick(user, "Hif'il");
    expect(await openStatus().findByText('Possible word, not confirmed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add to my words' })).toBeNull();
    expect(lookUp).not.toHaveBeenCalled();
  });

  it('says an irregular verb comes from a fixed list, never built by rule or checked', async () => {
    const user = await renderAt('/build?root=הלכ');
    expect(await screen.findByText('Built-in verb. It is irregular, so its forms come from a fixed list in Shoresh.')).toBeTruthy();
    expect(screen.queryByText(/built by rule/)).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'לָלֶכֶת' }));
    const notes = document.getElementById('form-notes-infinitive');
    expect(notes?.textContent).toContain('comes from a fixed list in Shoresh');
    expect(notes?.textContent).not.toContain('checked');
  });

  it('says a found irregular verb comes from a fixed list', async () => {
    const user = await renderAt('/build?root=היה');
    lookUp.mockResolvedValue({ word: 'x', matches: [verbEntry('לִהְיוֹת', 'ה - י - ה', "Pa'al", 'to be')], others: [] });
    await user.click(await screen.findByRole('button', { name: 'Check on Pealim' }));
    expect(await screen.findByText('Pealim confirms the verb. It is irregular, so its forms come from a fixed list in Shoresh.')).toBeTruthy();
    expect(screen.queryByText(/built by rule/)).toBeNull();
  });

  it('keeps the title of a tense a verb lacks, with a sentence in place of the table', async () => {
    await renderAt('/build?root=היה');
    const present = await screen.findByRole('region', { name: 'Present' });
    expect(within(present).getByText('This verb has no present tense in everyday Hebrew.')).toBeTruthy();
    expect(within(present).queryByRole('button')).toBeNull();
    cleanup();
    await renderAt('/build?root=יכל');
    expect(within(await screen.findByRole('region', { name: 'To ... (infinitive)' })).getByText('This verb has no infinitive.')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Commands (imperative)' })).getByText('This verb has no commands.')).toBeTruthy();
    cleanup();
    await renderAt('/build?root=כתב&binyan=pual');
    expect(within(await screen.findByRole('region', { name: 'To ... (infinitive)' })).getByText("Pu'al has no infinitive.")).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Commands (imperative)' })).getByText("Pu'al has no commands.")).toBeTruthy();
    cleanup();
    await renderAt('/build?root=כתב&binyan=hufal');
    expect(within(await screen.findByRole('region', { name: 'To ... (infinitive)' })).getByText("Huf'al has no infinitive.")).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Commands (imperative)' })).getByText("Huf'al has no commands.")).toBeTruthy();
    cleanup();
    await renderAt('/build?root=יצת&binyan=nifal');
    const general = 'Shoresh cannot build this part for this verb.';
    expect(within(await screen.findByRole('region', { name: 'To ... (infinitive)' })).getByText(general)).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Commands (imperative)' })).getByText(general)).toBeTruthy();
  });

  it('names the plural future forms for everyone while formal forms are hidden', async () => {
    const user = await renderAt('/build?root=כתב');
    const future = await screen.findByRole('region', { name: 'Future' });
    expect(within(future).getByText('you (pl.)')).toBeTruthy();
    expect(within(future).getByText('they')).toBeTruthy();
    expect(within(future).queryByText('you (m. pl.)')).toBeNull();
    await user.click(screen.getByLabelText('Show formal forms'));
    expect(within(future).getByText('you (m. pl.)')).toBeTruthy();
    expect(within(future).getByText('they (m.)')).toBeTruthy();
  });

  it('shows the form, a bad-root message, and a message for a pattern it cannot build', async () => {
    const user = await renderAt('/build');
    expect(screen.queryByRole('tab', { name: 'Verbs' })).toBeNull();
    await user.type(screen.getByLabelText('Root'), 'abc');
    await user.click(screen.getByRole('button', { name: 'Build' }));
    expect(await screen.findByText('Type a root of 3 or 4 Hebrew letters')).toBeTruthy();
    await user.clear(screen.getByLabelText('Root'));
    await user.type(screen.getByLabelText('Root'), 'ברכב');
    await user.click(screen.getByRole('button', { name: 'Build' }));
    await screen.findByRole('tab', { name: 'Verbs' });
    const list = await screen.findByRole('list', { name: 'Binyan' });
    expect(within(list).getByRole('button', { name: /^Pi'el/ }).getAttribute('aria-pressed')).toBe('true');
    await pick(user, "Pa'al");
    expect(await screen.findByText('Shoresh cannot build this verb pattern for this root')).toBeTruthy();
  });

  it('turns the label to Found on Pealim, and Add saves one word with source Pealim and two review cards', async () => {
    const user = await renderAt('/build?root=כתב&binyan=hifil');
    const word = hifilForm('כתב').forms.infinitive?.hebrew ?? '';
    lookUp.mockResolvedValue({ word: 'x', matches: [verbEntry(word, 'כ - ת - ב', "Hif'il", 'to dictate')], others: [] });
    expect(lookUp).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Check on Pealim' }));
    expect(await openStatus().findByText('Found on Pealim')).toBeTruthy();
    expect(openStatus().getByText('to dictate')).toBeTruthy();
    expect(screen.getByText('Pealim confirms the verb. These forms are built by rule.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add to my words' }));
    await waitFor(async () => expect(await listWords((await ensureDefaultLearner()).id)).toHaveLength(1));
    const [saved] = await listWords((await ensureDefaultLearner()).id);
    expect(saved?.source).toBe('Pealim');
    expect(saved?.root).toBe('כתב');
    expect(await db.reviews.where('wordId').equals(saved?.id ?? '').count()).toBe(2);
    expect(screen.queryByRole('button', { name: 'Add to my words' })).toBeNull();
  });

  it('says it may still exist after an empty answer, with no Add button', async () => {
    const user = await renderAt('/build?root=כתב&binyan=hifil');
    await user.click(await screen.findByRole('button', { name: 'Check on Pealim' }));
    expect(await screen.findByText('Not found on Pealim with this spelling. It may still exist.')).toBeTruthy();
    expect(openStatus().getByText('Not found on Pealim')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add to my words' })).toBeNull();
  });

  it('sends nothing before a tap, whatever is opened', async () => {
    const user = await renderAt('/build?root=כתב');
    await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
    await user.click(screen.getByRole('tab', { name: 'Verbs' }));
    await pick(user, "Nif'al");
    expect(lookUp).not.toHaveBeenCalled();
  });

  it.each([false, true])('Check all sends one request per unchecked word and a second only where the spellings differ and nothing was found (found: %s)', async (found) => {
    const user = await renderAt('/build?root=כתב');
    await screen.findByRole('button', { name: 'Check all' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const family = findFamily('כתב');
    const todo = BINYANIM.filter((b) => !family?.words.some((w) => w.partOfSpeech === 'verb' && w.binyan === b.id));
    const second = todo.filter((b) => {
      const r = conjugate('כתב', b.id);
      return r.ok && verbQueries(r.conjugation).length === 2;
    });
    expect(second.length).toBeGreaterThan(0);
    // The first spelling of one word is found: that word gets no second search.
    const luckyBinyan = second[0];
    const luckyConj = luckyBinyan ? conjugate('כתב', luckyBinyan.id) : null;
    if (!luckyBinyan || !luckyConj?.ok) throw new Error('no binyan with two searches');
    const luckyQuery = verbQueries(luckyConj.conjugation)[0];
    const luckyWord = luckyConj.conjugation.forms.infinitive?.hebrew ?? '';
    lookUp.mockImplementation((word) =>
      Promise.resolve(
        found && word === luckyQuery ? { word, matches: [verbEntry(luckyWord, 'כ - ת - ב', luckyBinyan.name)], others: [] } : empty(word),
      ),
    );
    expect(await screen.findByText(`${todo.length} words will be sent to Pealim.`)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Check all' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(lookUp).toHaveBeenCalledTimes(todo.length + (found ? 0 : second.length));
    expect(screen.getByText('No words left to check.')).toBeTruthy();
  });

  it('Stop ends a run, and a late answer after a root change changes nothing', async () => {
    const user = await renderAt('/build?root=כתב');
    await screen.findByRole('button', { name: 'Check all' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let finish: (r: PealimResult) => void = () => undefined;
    lookUp.mockImplementationOnce(() => new Promise<PealimResult>((resolve) => (finish = resolve)));
    await user.click(await screen.findByRole('button', { name: 'Check all' }));
    expect(await screen.findByText(/Checking 0 of/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await act(async () => {
      finish(empty('x'));
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(lookUp).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Check all' })).toBeTruthy();

    lookUp.mockClear();
    lookUp.mockImplementationOnce(() => new Promise<PealimResult>((resolve) => (finish = resolve)));
    await user.click(screen.getByRole('button', { name: 'Check all' }));
    await screen.findByText(/Checking 0 of/);
    await user.clear(screen.getByLabelText('Root'));
    await user.type(screen.getByLabelText('Root'), 'שמר');
    await user.click(screen.getByRole('button', { name: 'Build' }));
    await screen.findByRole('button', { name: 'Check all' });
    await act(async () => {
      finish({ word: 'x', matches: [verbEntry('x', 'כ - ת - ב', "Pa'al")], others: [] });
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(lookUp).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Found on Pealim')).toBeNull();
    expect(screen.queryByText(/Checking/)).toBeNull();
  });

  it('labels a verb found with another spelling, keeps the fact control focused, and confirms after a new check', async () => {
    const user = await renderAt('/build?root=נפל');
    lookUp.mockResolvedValue({ word: 'x', matches: [verbEntry('לִפּוֹל', 'נ - פ - ל', "Pa'al", 'to fall')], others: [] });
    await user.click(await screen.findByRole('button', { name: 'Check on Pealim' }));
    expect(await openStatus().findByText('Found on Pealim, spelled differently')).toBeTruthy();
    expect(screen.getByText(/The table may be wrong because a detail was guessed/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Shoresh guessed \d+ details? for this verb/ }).getAttribute('aria-expanded')).toBe('true');
    const control = screen.getByLabelText('Shape of the infinitive');
    expect(within(control).getByRole('option', { name: /^Guessed: / })).toBeTruthy();
    await user.selectOptions(control, 'First letter merges with the next');
    const same = screen.getByLabelText('Shape of the infinitive');
    expect(same).toBe(control);
    expect(document.activeElement).toBe(control);
    expect(await openStatus().findByText('Possible word, not confirmed')).toBeTruthy();
    expect(screen.getAllByText('לִפּוֹל').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Check on Pealim' }));
    expect(await openStatus().findByText('Found on Pealim')).toBeTruthy();
    expect(screen.getByLabelText('Shape of the infinitive')).toBe(control);
  });

  it('shows a note for a chosen form, hides formal forms until asked, and names the patterns it cannot build', async () => {
    const user = await renderAt('/build?root=כתב');
    expect(await screen.findByText('Tap a form to see why it looks that way.')).toBeTruthy();
    const form = await screen.findByRole('button', { name: 'לִכְתּוֹב' });
    form.focus();
    await user.keyboard('{Enter}');
    const notes = document.getElementById('form-notes-infinitive');
    expect(notes?.getAttribute('aria-live')).toBe('polite');
    expect(notes?.closest('section')?.contains(form)).toBe(true);
    expect(notes?.textContent).toContain('Example:');
    await user.click(form);
    expect(notes?.textContent).toBe('');
    expect(screen.queryByText('they (f.)')).toBeNull();
    const formal = screen.getByLabelText('Show formal forms') as HTMLInputElement;
    expect(formal.checked).toBe(false);
    await user.click(formal);
    expect(screen.getAllByText('they (f.)').length).toBeGreaterThan(0);

    const root = ['כתב', 'שמר', 'גמר', 'ספר', 'ילד', 'קרא'].find((r) => buildNouns(r).notBuilt.length > 0);
    expect(root).toBeDefined();
    await renderAtNouns(user, root ?? '');
    expect(await screen.findByText('We cannot build these for this root yet')).toBeTruthy();
  });

  it('lists the built-in nouns of the root once, also when a pattern builds the same word', async () => {
    const user = await renderAt('/build?root=כתב');
    await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
    const list = await screen.findByRole('list', { name: 'Built-in words' });
    expect(within(list).getAllByText('מִכְתָּב')).toHaveLength(1);
    expect(within(list).getAllByText('Built-in word').length).toBeGreaterThan(0);
    expect(screen.getByText(/Many of them are not used/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Possible words' })).toBeTruthy();
  });
});

describe('bringing the note of a form into view', () => {
  const scroll = vi.fn();
  beforeEach(() => {
    scroll.mockReset();
    Element.prototype.scrollIntoView = scroll;
  });
  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it('scrolls to the note after a choice, and not on closing, on loading or on a change of binyan', async () => {
    const user = await renderAt('/build?root=כתב');
    const form = await screen.findByRole('button', { name: 'לִכְתּוֹב' });
    expect(scroll).not.toHaveBeenCalled();
    await user.click(form);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.instances[0]).toBe(document.getElementById('form-notes-infinitive'));
    expect(scroll).toHaveBeenCalledWith({ behavior: 'instant', block: 'nearest' });
    await user.click(form);
    expect(document.getElementById('form-notes-infinitive')?.textContent).toBe('');
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(form);
    await user.click(form);
    expect(scroll).toHaveBeenCalledTimes(2);
    await pick(user, "Hif'il");
    await screen.findByRole('button', { name: 'לְהַכְתִּיב' });
    expect(scroll).toHaveBeenCalledTimes(2);
  });
});

describe('the list of binyanim and the checks', () => {
  const family = findFamily('כתב');
  const todo = BINYANIM.filter((b) => !family?.words.some((w) => w.partOfSpeech === 'verb' && w.binyan === b.id));
  const dual = todo.find((b) => {
    const r = conjugate('כתב', b.id);
    return r.ok && verbQueries(r.conjugation).length === 2;
  });
  const button = (name: string) => within(screen.getByRole('list', { name: 'Binyan' })).getByRole('button', { name: new RegExp(`^${name}`) });
  const hifilEntry = () => verbEntry(hifilForm('כתב').forms.infinitive?.hebrew ?? '', 'כ - ת - ב', "Hif'il", 'to dictate');

  it('shows every binyan with its verb and label after Check all, without choosing them', async () => {
    const user = await renderAt('/build?root=כתב');
    await screen.findByRole('button', { name: 'Check all' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    lookUp.mockImplementation((word) =>
      Promise.resolve(word === 'להכתיב' ? { word, matches: [hifilEntry()], others: [] } : empty(word)),
    );
    await user.click(screen.getByRole('button', { name: 'Check all' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(button("Hif'il").textContent).toContain('Found on Pealim');
    expect(button("Hif'il").textContent).toContain('to dictate');
    expect(button("Pi'el").textContent).toContain('Not found on Pealim');
    expect(button("Pa'al").textContent).toContain('Built-in word');
    expect(button("Pa'al").getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps a word at Checking between its two searches, and a stop after the first leaves it to check again', async () => {
    const user = await renderAt('/build?root=כתב');
    await screen.findByRole('button', { name: 'Check all' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const at = todo.findIndex((b) => b.id === dual?.id);
    expect(at).toBeGreaterThanOrEqual(0);
    await user.click(button(dual?.name ?? ''));
    await user.click(screen.getByRole('button', { name: 'Check all' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(at * 1000 + 1500);
    });
    const name = dual?.name ?? '';
    expect(button(name).textContent).toContain('Checking');
    expect(button(name).textContent).not.toContain('Not found');
    expect(screen.getByText('Trying other spellings…')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(button(name).textContent).toContain('Possible word, not confirmed');
    expect(screen.getByRole('button', { name: 'Check all' })).toBeTruthy();
  });

  it('drops the answer of a run that ended with a root change, also when the same root comes back', async () => {
    const user = await renderAt('/build?root=כתב');
    await screen.findByRole('button', { name: 'Check all' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let finish: (r: PealimResult) => void = () => undefined;
    lookUp.mockImplementationOnce(() => new Promise<PealimResult>((resolve) => (finish = resolve)));
    await user.click(screen.getByRole('button', { name: 'Check all' }));
    await screen.findByText(/Checking 0 of/);
    for (const root of ['שמר', 'כתב']) {
      await user.clear(screen.getByLabelText('Root'));
      await user.type(screen.getByLabelText('Root'), root);
      await user.click(screen.getByRole('button', { name: 'Build' }));
    }
    const first = todo[0];
    const conj = first ? conjugate('כתב', first.id) : null;
    if (!first || !conj?.ok) throw new Error('no binyan to check');
    await act(async () => {
      finish({ word: 'x', matches: [verbEntry(conj.conjugation.forms.infinitive?.hebrew ?? '', 'כ - ת - ב', first.name)], others: [] });
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(button(first.name).textContent).not.toContain('Found on Pealim');
    expect(button(first.name).textContent).not.toContain('Checking');
    lookUp.mockClear();
    await user.click(screen.getByRole('button', { name: 'Check all' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(lookUp).toHaveBeenCalled();
  });
});

describe('fixes found by probing', () => {
  it('sends every unchecked word again after an offline stop, and says the offline message once', async () => {
    const user = await renderAt('/build?root=כתב');
    await screen.findByRole('button', { name: 'Check all' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const family = findFamily('כתב');
    const todo = BINYANIM.filter((b) => !family?.words.some((w) => w.partOfSpeech === 'verb' && w.binyan === b.id));
    lookUp.mockRejectedValueOnce(new ApiError(0, 'offline'));
    await user.click(screen.getByRole('button', { name: 'Check all' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getAllByText('You are offline, so the lookup stopped. Retry when you are back online.')).toHaveLength(1);
    lookUp.mockClear();
    await user.click(screen.getByRole('button', { name: 'Check all' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    const dualCount = todo.filter((b) => {
      const r = conjugate('כתב', b.id);
      return r.ok && verbQueries(r.conjugation).length === 2;
    }).length;
    expect(lookUp).toHaveBeenCalledTimes(todo.length + dualCount);
  });

  it('counts a word owned without niqqud, with a final letter, as owned', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, { hebrew: 'הלך', english: 'to go', partOfSpeech: 'verb', tags: [] });
    await renderAt('/build?root=הלך');
    await openStatus().findByText('Built-in word');
    expect(await openStatus().findByText('Learned')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add to my words' })).toBeNull();
  });

  it('shows neither Add nor Learned until the learner\'s words have been read', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, { hebrew: 'הלך', english: 'to go', partOfSpeech: 'verb', tags: [] });
    let open: () => void = () => undefined;
    slowList.release = new Promise<void>((resolve) => (open = resolve));
    await renderAt('/build?root=הלך');
    await openStatus().findByText('Built-in word');
    expect(screen.queryByRole('button', { name: 'Add to my words' })).toBeNull();
    expect(screen.queryByText('Learned')).toBeNull();
    await act(async () => {
      open();
    });
    expect(await openStatus().findByText('Learned')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add to my words' })).toBeNull();
  });

  it('says on a noun card why its check failed', async () => {
    const user = await renderAt('/build?root=כתב');
    await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
    lookUp.mockRejectedValue(new ApiError(0, 'offline'));
    const panel = screen.getByRole('tabpanel', { name: 'Nouns' });
    const [first] = await within(panel).findAllByRole('button', { name: 'Check on Pealim' });
    await user.click(first as HTMLElement);
    const card = (first as HTMLElement).closest('.word-status') as HTMLElement;
    expect(await within(card).findByText('You are offline, so the lookup stopped. Retry when you are back online.')).toBeTruthy();
    // The check bar above does not say it a second time.
    expect(screen.getAllByText('You are offline, so the lookup stopped. Retry when you are back online.')).toHaveLength(1);
  });

  it('says the offline message once after Check all on the Nouns tab, in the check bar', async () => {
    const user = await renderAt('/build?root=כתב');
    await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
    lookUp.mockRejectedValue(new ApiError(0, 'offline'));
    await user.click(screen.getByRole('button', { name: 'Check all' }));
    const message = await screen.findByText('You are offline, so the lookup stopped. Retry when you are back online.');
    expect(message.closest('.check-bar')).not.toBeNull();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('reads out only the progress line during Check all', async () => {
    const user = await renderAt('/build?root=כתב');
    await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
    const panel = screen.getByRole('tabpanel', { name: 'Nouns' });
    const lines = () => Array.from(panel.querySelectorAll('.status-line'), (el) => el.getAttribute('aria-live'));
    lookUp.mockImplementation(() => new Promise(() => undefined));
    expect(new Set(lines())).toEqual(new Set(['polite']));
    await user.click(within(panel).getByRole('button', { name: 'Check all' }));
    await within(panel).findByText('Checking on Pealim…');
    expect(new Set(lines())).toEqual(new Set(['off']));
    expect(within(panel).getAllByRole('status').map((el) => el.textContent)).toEqual([expect.stringMatching(/^Checking 0 of \d+$/)]);
    await user.click(within(panel).getByRole('button', { name: 'Stop' }));
  });

  it('calls a verb built-in only while the table has its spelling', async () => {
    const user = await renderAt('/build?root=שמר&binyan=hifil');
    // The sound of the letter applies to the whole root: choose it where the verb is only a guess.
    await user.click(await screen.findByRole('button', { name: /Shoresh guessed/ }));
    await user.selectOptions(screen.getByLabelText(/Sound of/), 'Sin (s)');
    await pick(user, "Pa'al");
    expect(await openStatus().findByText('Possible word, not confirmed')).toBeTruthy();
    expect(openStatus().getByRole('button', { name: 'Check on Pealim' })).toBeTruthy();
    // A sound the learner has set keeps its control on the Nouns tab.
    await user.click(screen.getByRole('tab', { name: 'Nouns' }));
    expect(await screen.findByLabelText(/Sound of/)).toBeTruthy();
  });

  it('does not call the sound of ש a guess for a root the app knows, and keeps the notice for one it does not', async () => {
    const user = await renderAt('/build?root=שמר');
    await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
    expect(screen.queryByRole('button', { name: /Shoresh guessed/ })).toBeNull();
    cleanup();
    const again = await renderAt('/build?root=שער');
    await again.click(await screen.findByRole('tab', { name: 'Nouns' }));
    expect(await screen.findByRole('button', { name: /Shoresh guessed/ })).toBeTruthy();
  });

  it('shows guessed values on the Nouns tab too', async () => {
    const user = await renderAt('/build?root=שער');
    await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
    await user.click(await screen.findByRole('button', { name: /Shoresh guessed/ }));
    expect(within(screen.getByLabelText(/Sound of/)).getByRole('option', { name: 'Guessed: Shin (sh)' })).toBeTruthy();
  });

  it('moves focus to the heading of a typed root and to a word after its check', async () => {
    const user = await renderAt('/build');
    await user.type(screen.getByLabelText('Root'), 'כתב{Enter}');
    await screen.findByRole('tab', { name: 'Verbs' });
    await waitFor(() => expect(document.activeElement?.id).toBe('build-root-head'));
    await pick(user, "Hif'il");
    await user.click(await screen.findByRole('button', { name: 'Check on Pealim' }));
    await waitFor(() => expect(document.activeElement?.id).toBe('status-v:hifil'));
  });

  it('says only that Pealim spells the verb differently when there are no choices', async () => {
    const user = await renderAt('/build?root=כתב&binyan=hifil');
    lookUp.mockResolvedValue({ word: 'x', matches: [verbEntry('הִכְתִּיבָה', 'כ - ת - ב', "Hif'il")], others: [] });
    await user.click(await screen.findByRole('button', { name: 'Check on Pealim' }));
    expect(await screen.findByText('Pealim spells this verb differently, so some forms below may be wrong.')).toBeTruthy();
  });
});

describe('focus, history and the toast', () => {
  it('moves focus to the status at once on a check, while the answer is pending', async () => {
    lookUp.mockImplementation(() => new Promise<PealimResult>(() => undefined));
    const user = await renderAt('/build?root=כתב&binyan=hifil');
    await user.click(await screen.findByRole('button', { name: 'Check on Pealim' }));
    expect(document.activeElement?.id).toBe('status-v:hifil');
    expect(lookUp).toHaveBeenCalledTimes(1);
  });

  it('moves focus to the heading when the same root is submitted again', async () => {
    const user = await renderAt('/build?root=כתב');
    await screen.findByRole('tab', { name: 'Verbs' });
    await user.click(screen.getByLabelText('Root'));
    await user.keyboard('{Enter}');
    expect(document.activeElement?.id).toBe('build-root-head');
  });

  it('adds no history entry when the open binyan is chosen again', async () => {
    window.history.replaceState({}, '', '/build?root=כתב');
    const user = userEvent.setup();
    render(<App account="off" />);
    await screen.findByRole('tab', { name: 'Verbs' });
    const before = window.history.length;
    await user.click(within(screen.getByRole('list', { name: 'Binyan' })).getByRole('button', { name: /^Pa'al/ }));
    expect(window.history.length).toBe(before);
    await user.click(within(screen.getByRole('list', { name: 'Binyan' })).getByRole('button', { name: /^Pi'el/ }));
    expect(window.history.length).toBe(before + 1);
  });

  it('says the word is already in the list when nothing was saved', async () => {
    saveNothing.on = true;
    const user = await renderAt('/build?root=כתב&binyan=hifil');
    lookUp.mockResolvedValue({ word: 'x', matches: [verbEntry(hifilForm('כתב').forms.infinitive?.hebrew ?? '', 'כ - ת - ב', "Hif'il")], others: [] });
    await user.click(await screen.findByRole('button', { name: 'Check on Pealim' }));
    await user.click(await screen.findByRole('button', { name: 'Add to my words' }));
    expect(await screen.findByText('This word is already in your list.')).toBeTruthy();
    expect(screen.queryByText(/^Added /)).toBeNull();
  });
});

describe('saving and holding a run', () => {
  const me = async () => (await ensureDefaultLearner()).id;

  it('saves a built-in word with its root and two review cards, and then shows it as learned', async () => {
    const user = await renderAt('/build?root=כתב');
    await screen.findAllByText('לִכְתּוֹב');
    await user.click(await openStatus().findByRole('button', { name: 'Add to my words' }));
    await waitFor(async () => expect(await listWords(await me())).toHaveLength(1));
    const [saved] = await listWords(await me());
    expect(saved?.root).toBe('כתב');
    expect(await db.reviews.where('wordId').equals(saved?.id ?? '').count()).toBe(2);
    expect(await openStatus().findByText('Learned')).toBeTruthy();
  });

  it('leaves no Add button to tap twice while the list is read again', async () => {
    const user = await renderAt('/build?root=כתב');
    const add = await openStatus().findByRole('button', { name: 'Add to my words' });
    let open: () => void = () => undefined;
    slowList.release = new Promise<void>((resolve) => (open = resolve));
    await user.click(add);
    expect(await openStatus().findByText('Learned')).toBeTruthy();
    expect(openStatus().queryByRole('button', { name: 'Add to my words' })).toBeNull();
    slowList.release = null;
    await act(async () => {
      open();
    });
    expect(await listWords(await me())).toHaveLength(1);
  });

  it('saves a found word when the learner owns the same letters with other niqqud', async () => {
    const user = await renderAt('/build?root=קדמ&binyan=piel');
    const id = await me();
    const built = conjugate('קדמ', 'piel');
    const inf = built.ok ? (built.conjugation.forms.infinitive?.hebrew ?? '') : '';
    expect(inf).toContain('ַ');
    await act(async () => {
      await addWord(id, { hebrew: inf.replace('ַ', 'ִ'), english: 'other', partOfSpeech: 'verb', tags: [] });
    });
    lookUp.mockResolvedValue({ word: 'x', matches: [verbEntry(inf, 'ק - ד - מ', "Pi'el", 'to promote')], others: [] });
    await user.click(await screen.findByRole('button', { name: 'Check on Pealim' }));
    await openStatus().findByText('Found on Pealim');
    await user.click(await openStatus().findByRole('button', { name: 'Add to my words' }));
    await waitFor(async () => expect(await listWords(id)).toHaveLength(2));
    expect(screen.queryByText('This word is already in your list.')).toBeNull();
  });

  it('saves a found noun when the learner has only its "of" form, spelled the same', async () => {
    const user = await renderAt('/build?root=שבר');
    const { singular = '' } = buildNouns('שבר').candidates.find((c) => c.pattern.kind === 'noun') ?? {};
    const id = await me();
    await act(async () => {
      await addWord(id, { hebrew: singular, english: 'break of', partOfSpeech: 'noun', tags: [] });
    });
    lookUp.mockImplementation((word) =>
      Promise.resolve({ word, matches: [{ hebrew: singular, transliteration: 'x', root: 'ש - ב - ר', partOfSpeech: 'Noun – ketel pattern, masculine', meaning: 'break' }], others: [] }),
    );
    await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
    const card = Array.from(document.querySelectorAll<HTMLElement>('.noun-item')).find((c) => c.querySelector('.noun-hebrew')?.textContent === singular) as HTMLElement;
    await user.click(within(card).getByRole('button', { name: 'Check on Pealim' }));
    await within(card).findByText('Found on Pealim');
    expect(within(card).queryByText('Learned')).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'Add to my words' }));
    await within(card).findByText('Learned');
    expect((await listWords(id)).map((w) => w.english).sort()).toEqual(['break', 'break of']);
  });

  it('shows how a verb form is written without niqqud, only where the letters differ', async () => {
    const user = await renderAt('/build?root=דבר&binyan=piel');
    const item = async (group: string, who: string) =>
      within(await screen.findByRole('region', { name: group })).getByText(who, { selector: '.form-who' }).closest('li') as HTMLElement;
    expect((await item('Past', 'he')).querySelector('.plain-line')).toHaveTextContent('Without niqqud: דיבר');
    expect((await item('Present', 'he, I, you (m.)')).querySelector('.plain-line')).toBeNull();
    expect(document.querySelector('.open-verb .plain-line')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Nif'al/ }));
    await waitFor(() => expect(document.querySelector('.open-verb .plain-line')).toHaveTextContent('Without niqqud: להידבר'));
  });

  it('says a save failed, keeps the Add button, and a retry saves exactly one word', async () => {
    saveNothing.fail = true;
    const user = await renderAt('/build?root=כתב&binyan=hifil');
    lookUp.mockResolvedValue({ word: 'x', matches: [verbEntry(hifilForm('כתב').forms.infinitive?.hebrew ?? '', 'כ - ת - ב', "Hif'il")], others: [] });
    await user.click(await screen.findByRole('button', { name: 'Check on Pealim' }));
    await user.click(await openStatus().findByRole('button', { name: 'Add to my words' }));
    expect(await screen.findByText('Could not add this word. Try again.')).toBeTruthy();
    expect(await listWords(await me())).toHaveLength(0);
    saveNothing.fail = false;
    await user.click(openStatus().getByRole('button', { name: 'Add to my words' }));
    await waitFor(async () => expect(await listWords(await me())).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText('Could not add this word. Try again.')).toBeNull());
  });

  it('builds the nouns with a sound of the letter chosen on the Verbs tab', async () => {
    const user = await renderAt('/build?root=לבש');
    await user.click(await screen.findByRole('button', { name: /^Shoresh guessed/ }));
    await user.selectOptions(screen.getByLabelText(/Sound of/), 'sin');
    await user.click(screen.getByRole('tab', { name: 'Nouns' }));
    expect((await screen.findAllByText('לְבִישָׂה')).length).toBeGreaterThan(0);
  });

  it('holds app updates while a run is going, and releases them when the run ends', async () => {
    const user = await renderAt('/build?root=שבר');
    await screen.findByRole('button', { name: 'Check all' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let finish: (r: PealimResult) => void = () => undefined;
    lookUp.mockImplementationOnce(() => new Promise<PealimResult>((resolve) => (finish = resolve)));
    expect(isBusy()).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Check all' }));
    await screen.findByText(/Checking 0 of/);
    expect(isBusy()).toBe(true);
    await act(async () => {
      finish(empty('x'));
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByText('No words left to check.')).toBeTruthy();
    expect(isBusy()).toBe(false);
  });

  it('stops a run, and sends no more requests, when the learner leaves the page', async () => {
    const user = await renderAt('/build?root=שבר');
    await screen.findByRole('button', { name: 'Check all' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let finish: (r: PealimResult) => void = () => undefined;
    lookUp.mockImplementationOnce(() => new Promise<PealimResult>((resolve) => (finish = resolve)));
    await user.click(screen.getByRole('button', { name: 'Check all' }));
    await screen.findByText(/Checking 0 of/);
    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Words' }));
    await screen.findByRole('heading', { level: 1, name: 'Words' });
    expect(isBusy()).toBe(false);
    await act(async () => {
      finish(empty('x'));
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(lookUp).toHaveBeenCalledTimes(1);
  });

  it('keeps a gap of at least one second between the first and the second search of a word', async () => {
    const user = await renderAt('/build?root=שבר&binyan=nifal');
    await screen.findByRole('button', { name: 'Check on Pealim' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const at: number[] = [];
    lookUp.mockImplementation((word) => {
      at.push(Date.now());
      return Promise.resolve(empty(word));
    });
    await user.click(screen.getByRole('button', { name: 'Check on Pealim' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(at).toHaveLength(2);
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeGreaterThanOrEqual(1000);
  });
});

describe('FactNotice', () => {
  const props = { guessed: ['futureVowel'] as const, set: [] as never[], given: {}, root: 'גמר', subject: 'this verb', onChange: () => undefined };
  const summary = () => screen.getByRole('button', { name: /Shoresh guessed/ });

  it.each([
    ['גמר', false],
    ['גוד', true],
  ])('offers the vav choice for the root %s only when its middle letter is vav (%s)', (root, offered) => {
    render(<FactNotice {...props} guessed={['intensive']} root={root} scope="x" forceOpen />);
    const control = screen.getByLabelText("How pi'el, pu'al and hitpa'el are built");
    expect(within(control).getByRole('option', { name: 'Middle letter doubles' })).toBeTruthy();
    expect(within(control).queryByRole('option', { name: 'Middle vav stays a consonant' }) !== null).toBe(offered);
  });

  it('is closed on the next scope, even after a control was used', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<FactNotice {...props} scope="גמר:paal" forceOpen={false} />);
    expect(summary().getAttribute('aria-expanded')).toBe('false');
    await user.click(summary());
    await user.selectOptions(screen.getByLabelText(/Future sound/), 'a');
    expect(summary().getAttribute('aria-expanded')).toBe('true');
    rerender(<FactNotice {...props} scope="גמר:piel" forceOpen={false} />);
    expect(summary().getAttribute('aria-expanded')).toBe('false');
  });

  it('opens again when it is forced open anew, though the learner closed it before', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<FactNotice {...props} scope="גמר:paal" forceOpen />);
    expect(summary().getAttribute('aria-expanded')).toBe('true');
    await user.click(summary());
    expect(summary().getAttribute('aria-expanded')).toBe('false');
    rerender(<FactNotice {...props} scope="גמר:paal" forceOpen={false} />);
    rerender(<FactNotice {...props} scope="גמר:paal" forceOpen />);
    expect(summary().getAttribute('aria-expanded')).toBe('true');
  });
});

async function renderAtNouns(user: ReturnType<typeof userEvent.setup>, root: string) {
  await user.clear(screen.getByLabelText('Root'));
  await user.type(screen.getByLabelText('Root'), root);
  await user.click(screen.getByRole('button', { name: 'Build' }));
  await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
}

describe('the notes of the built forms', () => {
  it('gives "Regular pattern" only to a form in which every root letter stays, for every built-in and fixture root', () => {
    const roots = new Set<string>();
    for (const family of ROOT_FAMILIES) roots.add(family.root.replace(/[^א-ת]/g, ''));
    for (const line of fixture.split('\n').slice(1)) if (line) roots.add(line.split('\t')[0] ?? '');
    const plain = (s: string) => s.replace(/[^א-ת]/g, '').replace(/ך/g, 'כ').replace(/ם/g, 'מ').replace(/ן/g, 'נ').replace(/ף/g, 'פ').replace(/ץ/g, 'צ');
    let seen = 0;
    for (const root of roots) {
      for (const binyan of ['paal', 'nifal', 'piel', 'pual', 'hifil', 'hufal', 'hitpael'] as const) {
        const r = conjugate(root, binyan);
        if (!r.ok) continue;
        for (const [slot, f] of Object.entries(r.conjugation.forms)) {
          if (!f?.rules.includes('strong.template')) continue;
          seen += 1;
          const letters = Array.from(plain(f.hebrew));
          let at = 0;
          const stays = Array.from(root).every((c) => (at = letters.indexOf(c, at) + 1) > 0);
          expect(stays, `${root} ${binyan} ${slot} ${f.hebrew}`).toBe(true);
        }
      }
    }
    expect(fixture.length).toBeGreaterThan(0);
    expect(seen).toBeGreaterThan(100);
  });
});
