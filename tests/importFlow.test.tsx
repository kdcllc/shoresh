// End-to-end import flow across screens: the whole <App router="memory" /> with
// fake-indexeddb (tests/setup.ts) and user-event. The learner pastes a Pealim-style
// dictionary table, previews it, imports it, and finds the words on Words, Roots and
// Review. No network: nothing here fetches, and the fixture is short and hand-written.

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { addLearner, addWord, db, ensureDefaultLearner, listLearners, listWords } from '../src/data/db';
import type { PealimResult } from '../src/domain/api';
import type { ReviewDirection } from '../src/domain/types';

// The lookup tab talks to a fake API client; saveImport can be held open to switch learner mid-save.
const fake = vi.hoisted(() => ({
  lookUp: null as ((word: string) => Promise<PealimResult>) | null,
  save: null as Promise<void> | null,
  /** Holds the answer of planImport for some learners: returns the promise to wait for, or null. */
  plan: null as ((learnerId: string) => Promise<void> | null) | null,
  lookUps: [] as string[],
}));

vi.mock('../src/data/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/apiClient')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      lookUpPealim: (word: string) => {
        fake.lookUps.push(word);
        return fake.lookUp ? fake.lookUp(word) : Promise.reject(new Error('no fake lookup'));
      },
    },
  };
});

vi.mock('../src/data/importWords', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/importWords')>();
  return {
    ...actual,
    planImport: async (...args: Parameters<typeof actual.planImport>) => {
      const hold = fake.plan?.(args[0]);
      const answer = await actual.planImport(...args);
      await hold;
      return answer;
    },
    saveImport: async (...args: Parameters<typeof actual.saveImport>) => {
      await fake.save;
      return actual.saveImport(...args);
    },
  };
});

// Original fixture words with full niqqud. None of them is in the seed list, so their
// roots, parts of speech, gender and binyan can only come from the pasted table.
const CHEDER = 'חֶדֶר'; // room (masculine noun, root ח־ד־ר)
const RAKAD = 'רָקַד'; // danced / to dance (pa'al verb, root ר־ק־ד)
const CHAZAK = 'חָזָק'; // strong (adjective, root ח־ז־ק)

/** A dictionary table as a browser copies it: a header row, then tab-separated cells. */
const PEALIM_TABLE = [
  ['Word', 'Root', 'Part of speech', 'Meaning'],
  [`${CHEDER} cheder`, 'ח - ד - ר', 'Noun – masculine', 'room'],
  [`${RAKAD} rakad`, 'ר - ק - ד', "Verb – pa'al", 'to dance'],
  [`${CHAZAK} chazak`, 'ח - ז - ק', 'Adjective', 'strong'],
]
  .map((cells) => cells.join('\t'))
  .join('\n');

/** Both review directions, sorted. */
const BOTH_DIRECTIONS: ReviewDirection[] = ['en-he', 'he-en'];

const NO_WORDS = 'No words yet. Add the words you learned today.';
const NO_ROOTS = 'No roots yet. Give a word a root and it shows here.';
const NOTHING_DUE = 'Nothing to review right now.';

beforeEach(async () => {
  fake.lookUp = null;
  fake.save = null;
  fake.plan = null;
  fake.lookUps = [];
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function nav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Main' });
}

/** Waits until the header shows the learner `name`. */
async function waitLearner(name: string) {
  await within(screen.getByRole('banner')).findByText(name, { selector: 'bdi' });
}

async function go(user: UserEvent, label: 'Words' | 'Review' | 'Roots' | 'Settings') {
  await user.click(within(nav()).getByRole('link', { name: label }));
  await screen.findByRole('heading', { level: 1, name: label });
}

/** Hebrew text of each word in the Words list, in list order. */
function wordListHebrew(): string[] {
  return Array.from(document.querySelectorAll('.word-list .word-hebrew'), (el) => el.textContent ?? '');
}

/** Body rows of the import preview table. */
function previewRows(): HTMLTableRowElement[] {
  return Array.from(screen.getByRole('table').querySelectorAll('tbody tr'));
}

/** From the Words page: opens "Import words", pastes `text` and presses Preview. */
async function pasteAndPreview(user: UserEvent, text: string) {
  await user.click(screen.getByRole('link', { name: 'Import words' }));
  await screen.findByRole('heading', { level: 1, name: 'Import words' });
  await user.click(screen.getByRole('tab', { name: 'Paste or file' }));
  await user.click(screen.getByLabelText('Paste words', { selector: 'textarea' }));
  await user.paste(text);
  await user.click(screen.getByRole('button', { name: 'Preview' }));
  await screen.findByText('Format: Pealim dictionary table');
}

/** Imports the previewed rows and returns to the Words page through the notice link. */
async function importAndGoToWords(user: UserEvent, count: number) {
  await user.click(screen.getByRole('button', { name: `Import ${count} words` }));
  const notice = await screen.findByText(new RegExp(`^Added ${count} words\\.`));
  await user.click(within(notice).getByRole('link', { name: 'Go to words' }));
  await screen.findByRole('heading', { level: 1, name: 'Words' });
}

describe('importing a pasted Pealim dictionary table', () => {
  it('shows the words on Words, their roots on Roots and two due cards per word on Review', async () => {
    const user = userEvent.setup();
    render(<App router="memory" />);
    expect(await screen.findByText(NO_WORDS)).toBeInTheDocument();
    await waitLearner('Me');

    // --- Preview: the table is detected and all three rows are new.
    await pasteAndPreview(user, PEALIM_TABLE);
    expect(screen.getByText('3 new · 0 already have · 0 with problems')).toBeInTheDocument();
    const rows = previewRows();
    expect(rows.map((tr) => tr.cells[1]?.textContent)).toEqual([CHEDER, RAKAD, CHAZAK]);
    expect(rows.map((tr) => tr.cells[3]?.textContent)).toEqual(['ח־ד־ר', 'ר־ק־ד', 'ח־ז־ק']);
    expect(rows.map((tr) => tr.cells[4]?.textContent)).toEqual(['Noun', 'Verb', 'Adjective']);
    expect(rows.map((tr) => tr.cells[5]?.textContent)).toEqual(['New', 'New', 'New']);
    // Precondition: Pealim is the chosen source.
    expect(screen.getByRole('combobox', { name: 'Source' })).toHaveValue('Pealim');

    await importAndGoToWords(user, 3);

    // --- Words: the three words, with transliteration, meaning and root chip.
    expect(await screen.findByText('3 words')).toBeInTheDocument();
    expect(wordListHebrew().sort()).toEqual([CHEDER, RAKAD, CHAZAK].sort());
    const cheder = screen.getByText(CHEDER, { selector: '.word-hebrew' }).closest('li') as HTMLElement;
    expect(within(cheder).getByText('room')).toBeInTheDocument();
    expect(within(cheder).getByText('cheder')).toBeInTheDocument();
    expect(cheder.querySelector('a.root-chip')?.textContent).toBe('Root ח־ד־ר');

    // The stored words keep the pasted Hebrew and carry the parsed details and source.
    const [me] = await listLearners();
    if (!me) throw new Error('no learner');
    const stored = await listWords(me.id);
    const byHebrew = new Map(stored.map((w) => [w.hebrew, w]));
    expect(byHebrew.get(CHEDER)).toMatchObject({ root: 'חדר', partOfSpeech: 'noun', gender: 'masculine' });
    expect(byHebrew.get(RAKAD)).toMatchObject({ root: 'רקד', partOfSpeech: 'verb', binyan: 'paal' });
    expect(byHebrew.get(CHAZAK)).toMatchObject({ root: 'חזק', partOfSpeech: 'adjective', english: 'strong' });
    expect(stored.map((w) => w.source)).toEqual(['Pealim', 'Pealim', 'Pealim']);

    // --- Roots: each root shows once with a count of 1.
    await go(user, 'Roots');
    const yourRoots = await screen.findByRole('list', { name: 'Your roots' });
    const rootItems = within(yourRoots)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
      .sort();
    expect(rootItems).toEqual(['ח־ד־ר1 word', 'ח־ז־ק1 word', 'ר־ק־ד1 word'].sort());

    // --- Review: 3 words in 2 directions are 6 due cards.
    const now = Date.now();
    await go(user, 'Review');
    expect(await screen.findByText('1 of 6')).toBeInTheDocument();
    const reviews = await db.reviews.where('learnerId').equals(me.id).toArray();
    expect(reviews).toHaveLength(6);
    expect(reviews.every((r) => Date.parse(r.dueAt) <= now)).toBe(true);
    for (const word of stored) {
      const directions = reviews
        .filter((r) => r.wordId === word.id)
        .map((r) => r.direction)
        .sort();
      expect(directions).toEqual(BOTH_DIRECTIONS);
    }
  });

  it('reports every row as "Already have" when the same paste is imported again', async () => {
    const user = userEvent.setup();
    render(<App router="memory" />);
    expect(await screen.findByText(NO_WORDS)).toBeInTheDocument();
    await waitLearner('Me');
    await pasteAndPreview(user, PEALIM_TABLE);
    await importAndGoToWords(user, 3);
    expect(await screen.findByText('3 words')).toBeInTheDocument();

    // --- The same paste again: nothing is new and nothing can be imported.
    await pasteAndPreview(user, PEALIM_TABLE);
    expect(screen.getByText('0 new · 3 already have · 0 with problems')).toBeInTheDocument();
    const rows = previewRows();
    expect(rows).toHaveLength(3);
    expect(rows.map((tr) => tr.cells[5]?.textContent)).toEqual(['Already have', 'Already have', 'Already have']);
    expect(within(screen.getByRole('table')).queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Import 0 words' })).toBeDisabled();

    // Still three words and six review states: nothing was added twice.
    expect(await db.words.count()).toBe(3);
    expect(await db.reviews.count()).toBe(6);
  });

  it("imports for one learner only: the other learner's lists stay empty", async () => {
    const user = userEvent.setup();
    render(<App router="memory" />);
    expect(await screen.findByText(NO_WORDS)).toBeInTheDocument();
    await waitLearner('Me');

    // Add the second learner "Wife" in Settings; "Me" stays the current learner.
    await go(user, 'Settings');
    await user.type(screen.getByRole('textbox', { name: 'New learner name' }), 'Wife');
    await user.click(screen.getByRole('button', { name: 'Add learner' }));
    expect(await screen.findByText('Wife', { selector: '.notice bdi' })).toBeInTheDocument();
    const switcher = screen.getByRole('combobox', { name: 'Switch learner' });
    await within(switcher).findByRole('option', { name: 'Wife' });
    await waitLearner('Me');

    // Import for "Me".
    await go(user, 'Words');
    await pasteAndPreview(user, PEALIM_TABLE);
    await importAndGoToWords(user, 3);
    expect(await screen.findByText('3 words')).toBeInTheDocument();

    // Precondition: both learners exist and only "Me" has words.
    const learners = await listLearners();
    const me = learners.find((l) => l.name === 'Me');
    const wife = learners.find((l) => l.name === 'Wife');
    if (!me || !wife) throw new Error('learners missing');
    expect(await listWords(me.id)).toHaveLength(3);

    // --- Switch to "Wife": Words, Roots and Review are empty.
    await user.selectOptions(switcher, 'Wife');
    await waitLearner('Wife');
    await go(user, 'Words');
    expect(await screen.findByText(NO_WORDS)).toBeInTheDocument();
    expect(screen.queryByText(CHEDER)).not.toBeInTheDocument();
    await go(user, 'Roots');
    expect(await screen.findByText(NO_ROOTS)).toBeInTheDocument();
    await go(user, 'Review');
    expect(await screen.findByText(NOTHING_DUE)).toBeInTheDocument();
    expect(await listWords(wife.id)).toEqual([]);
    expect(await db.reviews.where('learnerId').equals(wife.id).count()).toBe(0);

    // Switching back shows the imported words again.
    await user.selectOptions(switcher, 'Me');
    await waitLearner('Me');
    await go(user, 'Words');
    expect(await screen.findByText('3 words')).toBeInTheDocument();
    expect(wordListHebrew().sort()).toEqual([CHEDER, RAKAD, CHAZAK].sort());
  });
});

// --- Look up words: the Pealim lookup tab, with a fake API client ---

const CHEDER_VARIANT = 'חָדָר'; // the same letters as CHEDER, other vowels

const ROOM: PealimResult = {
  word: 'room',
  matches: [
    { hebrew: CHEDER, transliteration: 'cheder', root: 'ח - ד - ר', partOfSpeech: 'Noun – masculine', meaning: 'room' },
    { hebrew: CHEDER_VARIANT, transliteration: 'chadar', root: 'ח - ד - ר', partOfSpeech: 'Verb – pa\'al', meaning: 'room (rare)' },
  ],
  others: [],
};
const STRONG: PealimResult = {
  word: 'strong',
  matches: [{ hebrew: CHAZAK, transliteration: 'chazak', root: 'ח - ז - ק', partOfSpeech: 'Adjective', meaning: 'strong' }],
  others: [],
};

function useFakeLookup() {
  fake.lookUp = (word) => Promise.resolve(word === 'room' ? ROOM : STRONG);
}

/** The list item of the entry with this transliteration. */
function entryItem(transliteration: string): HTMLElement {
  const item = screen.getByText(transliteration).closest('li');
  if (!item) throw new Error(`no entry ${transliteration}`);
  return item;
}

async function openLookup(user: UserEvent) {
  await user.click(screen.getByRole('link', { name: 'Import words' }));
  await screen.findByRole('heading', { level: 1, name: 'Import words' });
}

async function lookUpWords(user: UserEvent, text: string) {
  await user.type(screen.getByRole('textbox', { name: 'Words to look up' }), text);
  await user.click(screen.getByRole('button', { name: 'Look up' }));
}

describe('looking words up on Pealim', () => {
  it('adds the ticked variations, niqqud variants included, with their details and source Pealim', async () => {
    useFakeLookup();
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'room, strong');
    await screen.findByRole('heading', { level: 3, name: 'strong' });
    await screen.findByText('chazak', {}, { timeout: 4000 });

    // The best match of each word is ticked; the variant that differs only in niqqud is not.
    expect(screen.getAllByRole('checkbox').map((b) => (b as HTMLInputElement).checked)).toEqual([true, false, true]);
    await user.click(screen.getAllByRole('checkbox')[1] as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Add 3 words' }));
    expect(await screen.findByText(/^Added 3 words\./)).toBeInTheDocument();

    const [me] = await listLearners();
    if (!me) throw new Error('no learner');
    const stored = await listWords(me.id);
    const byHebrew = new Map(stored.map((w) => [w.hebrew, w]));
    expect(stored).toHaveLength(3);
    expect(byHebrew.get(CHEDER)).toMatchObject({
      english: 'room', root: 'חדר', partOfSpeech: 'noun', gender: 'masculine', transliteration: 'cheder', source: 'Pealim',
    });
    expect(byHebrew.get(CHEDER_VARIANT)).toMatchObject({ root: 'חדר', partOfSpeech: 'verb', binyan: 'paal', transliteration: 'chadar', source: 'Pealim' });
    expect(byHebrew.get(CHAZAK)).toMatchObject({ root: 'חזק', partOfSpeech: 'adjective', transliteration: 'chazak', source: 'Pealim' });
    expect(await db.reviews.count()).toBe(6);

    // The added entries now show as owned and cannot be ticked.
    expect((await screen.findAllByText('Already have')).length).toBe(3);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('marks owned entries (a different niqqud is a different word) and follows a learner switch', async () => {
    useFakeLookup();
    const me = await ensureDefaultLearner();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    // Me has one spelling, Dana the other.
    await addWord(me.id, { hebrew: CHEDER, english: 'room', partOfSpeech: 'noun', tags: [] });
    await addWord(dana.id, { hebrew: CHEDER_VARIANT, english: 'room', partOfSpeech: 'noun', tags: [] });
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'room');

    expect(await screen.findByText('Already have')).toBeInTheDocument();
    expect(entryItem('cheder')).toHaveTextContent('Already have');
    expect(entryItem('chadar')).not.toHaveTextContent('Already have');
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);

    // For Dana the other spelling is owned, and only that one.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), dana.id);
    await waitFor(() => expect(entryItem('chadar')).toHaveTextContent('Already have'));
    expect(entryItem('cheder')).not.toHaveTextContent('Already have');
    expect(screen.getAllByText('Already have')).toHaveLength(1);
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);

    // Back to the first learner: owned as before.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), me.id);
    await waitFor(() => expect(entryItem('cheder')).toHaveTextContent('Already have'));
    expect(entryItem('chadar')).not.toHaveTextContent('Already have');
  });

  it("does not show the first learner's owned entries while the next learner's answer is awaited", async () => {
    useFakeLookup();
    const me = await ensureDefaultLearner();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    await addWord(me.id, { hebrew: CHEDER, english: 'room', partOfSpeech: 'noun', tags: [] });
    await addWord(dana.id, { hebrew: CHEDER_VARIANT, english: 'room', partOfSpeech: 'noun', tags: [] });
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'room');
    await waitFor(() => expect(entryItem('cheder')).toHaveTextContent('Already have'));

    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.plan = (id) => (id === dana.id ? held : null);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), dana.id);
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByText('Already have')).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(entryItem('chadar')).toHaveTextContent('Already have'));
    expect(screen.getAllByText('Already have')).toHaveLength(1);
  });

  it("does not let the first learner's late answer replace the next learner's marks", async () => {
    useFakeLookup();
    const me = await ensureDefaultLearner();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    await addWord(me.id, { hebrew: CHEDER, english: 'room', partOfSpeech: 'noun', tags: [] });
    await addWord(dana.id, { hebrew: CHEDER_VARIANT, english: 'room', partOfSpeech: 'noun', tags: [] });
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.plan = (id) => (id === me.id ? held : null);
    await lookUpWords(user, 'room');
    await screen.findByText('chadar');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), dana.id);
    await waitFor(() => expect(entryItem('chadar')).toHaveTextContent('Already have'));
    release();
    await new Promise((r) => setTimeout(r, 100));
    expect(entryItem('chadar')).toHaveTextContent('Already have');
    expect(screen.getAllByText('Already have')).toHaveLength(1);
  });

  it('never adds a running save to the learner switched to', async () => {
    useFakeLookup();
    const me = await ensureDefaultLearner();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'room');
    await screen.findByRole('button', { name: 'Add 1 word' });

    let finish = () => {};
    fake.save = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await user.click(screen.getByRole('button', { name: 'Add 1 word' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), dana.id);
    finish();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Adding…' })).not.toBeInTheDocument());

    expect(await listWords(me.id)).toHaveLength(1);
    expect(await listWords(dana.id)).toHaveLength(0);
    expect(screen.queryByText(/^Added/)).not.toBeInTheDocument();
    // Dana's own choice stays unsaved.
    expect(screen.getByRole('button', { name: 'Add 1 word' })).toBeEnabled();
  });

  it('keeps the choices and says so when saving fails', async () => {
    useFakeLookup();
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'room');
    await screen.findByRole('button', { name: 'Add 1 word' });
    const fail = () => {
      throw new Error('forced failure');
    };
    db.words.hook('creating', fail);
    try {
      await user.click(screen.getByRole('button', { name: 'Add 1 word' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/forced failure.*No words were added; your choices are kept/);
    } finally {
      db.words.hook('creating').unsubscribe(fail);
    }
    expect(screen.getAllByRole('checkbox')[0]).toBeChecked();
    expect(screen.getByRole('button', { name: 'Add 1 word' })).toBeEnabled();
    expect(await db.words.count()).toBe(0);
  });

  it('asks before leaving with ticked entries not yet added', async () => {
    useFakeLookup();
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'room');
    await screen.findByRole('button', { name: 'Add 1 word' });
    await user.click(within(nav()).getByRole('link', { name: 'Review' }));
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
  });
});

/** Opens the other tab and comes back with clicks that do not focus the tab, as in Safari. */
function visitPasteTabWithoutFocus() {
  (document.activeElement as HTMLElement | null)?.blur();
  fireEvent.click(screen.getByRole('tab', { name: 'Paste or file' }));
  expect(screen.queryByRole('textbox', { name: 'Words to look up' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Look up words' }));
}

describe('looking words up: saving and the keyboard', () => {
  it('keeps focus on the tab when it is opened again after an add', async () => {
    useFakeLookup();
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'strong');
    await user.click(await screen.findByRole('button', { name: 'Add 1 word' }));
    await screen.findByText(/^Added 1 word\./);

    const lookupTab = screen.getByRole('tab', { name: 'Look up words' });
    lookupTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Paste or file' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Look up words' })).toHaveFocus();
    expect(screen.getByText(/^Added 1 word\./)).toBeInTheDocument();

    visitPasteTabWithoutFocus();
    expect(screen.getByText(/^Added 1 word\./)).toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });

  it('keeps focus on the tab when it is opened again after a failed save', async () => {
    useFakeLookup();
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'strong');
    const failing = Promise.reject(new Error('forced failure'));
    failing.catch(() => undefined); // awaited only once Add is pressed
    fake.save = failing;
    await user.click(await screen.findByRole('button', { name: 'Add 1 word' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/forced failure/);
    // The learner stayed at the button, so focus is there.
    expect(screen.getByRole('button', { name: 'Add 1 word' })).toHaveFocus();

    screen.getByRole('tab', { name: 'Look up words' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Paste or file' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Look up words' })).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(/forced failure/);

    visitPasteTabWithoutFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(/forced failure/);
    expect(document.body).toHaveFocus();
  });

  it.each([
    ['succeeds', false],
    ['fails', true],
  ] as const)('leaves focus in the box when a save that %s ends while the learner types', async (_name, fails) => {
    useFakeLookup();
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'strong');
    await screen.findByRole('button', { name: 'Add 1 word' });
    let end = () => {};
    fake.save = new Promise<void>((resolve, reject) => {
      end = () => (fails ? reject(new Error('forced failure')) : resolve());
    });
    await user.click(screen.getByRole('button', { name: 'Add 1 word' }));
    const box = screen.getByRole('textbox', { name: 'Words to look up' });
    await user.type(box, ', ca');
    end();
    if (fails) expect(await screen.findByRole('alert')).toHaveTextContent(/forced failure/);
    else expect(await screen.findByText(/^Added 1 word\./)).toBeInTheDocument();
    expect(box).toHaveFocus();
  });

  it('puts focus on Start review after an add when the learner stays at the button', async () => {
    useFakeLookup();
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'strong');
    await user.click(await screen.findByRole('button', { name: 'Add 1 word' }));
    await screen.findByText(/^Added 1 word\./);
    expect(screen.getByRole('link', { name: 'Start review' })).toHaveFocus();
  });

  it('does not start a lookup on Enter while a save runs, and a finished save clears only its own ticks', async () => {
    useFakeLookup();
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'room');
    await screen.findByRole('button', { name: 'Add 1 word' });
    expect(fake.lookUps).toEqual(['room']);

    let finish = () => {};
    fake.save = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await user.click(screen.getByRole('button', { name: 'Add 1 word' }));
    expect(screen.getByRole('button', { name: 'Adding…' })).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Words to look up' }), ', cat{Enter}');
    expect(screen.queryByRole('heading', { level: 3, name: 'cat' })).not.toBeInTheDocument();
    expect(fake.lookUps).toEqual(['room']);

    // A choice made while the save runs is not part of it.
    await user.click(screen.getAllByRole('checkbox')[1] as HTMLElement);
    finish();
    await screen.findByText(/^Added 1 word\./);
    expect(await db.words.count()).toBe(1);
    expect(entryItem('chadar').querySelector('input')).toBeChecked();
    expect(screen.getByRole('button', { name: 'Add 1 word' })).toBeEnabled();
  });
});

/**
 * A click as in Safari: a button, checkbox or link gets no focus. Focus goes to the nearest element
 * around it with a tabindex (often <main>), or to a text box or select that was clicked.
 */
function safariClick(el: HTMLElement) {
  const target = el.closest<HTMLElement>('[tabindex], textarea, select, input:not([type="checkbox"])');
  if (target) target.focus();
  else (document.activeElement as HTMLElement | null)?.blur();
  fireEvent.click(el);
}

describe('focus when a save from the lookup tab ends', () => {
  beforeEach(() => {
    useFakeLookup();
  });

  /** Looks up "room" (its first entry is ticked) and holds the save that Add will start. */
  async function readyToAdd() {
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');
    await openLookup(user);
    await lookUpWords(user, 'room');
    const add = await screen.findByRole('button', { name: 'Add 1 word' });
    let finish = () => {};
    let fail = () => {};
    const save = new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = () => reject(new Error('forced failure'));
    });
    save.catch(() => undefined); // awaited only once Add is pressed
    fake.save = save;
    return {
      add,
      async end(fails = false) {
        expect(screen.getByRole('button', { name: 'Adding…' })).toBeDisabled();
        if (fails) {
          fail();
          expect(await screen.findByRole('alert')).toHaveTextContent(/forced failure/);
        } else {
          finish();
          await screen.findByText(/^Added 1 word\./);
        }
      },
    };
  }

  const box = () => screen.getByRole('textbox', { name: 'Words to look up' });
  const startReview = () => screen.getByRole('link', { name: 'Start review' });
  const main = () => screen.getByRole('main');

  it('Safari: goes to Start review when the learner waits', async () => {
    const { add, end } = await readyToAdd();
    safariClick(add);
    expect(main()).toHaveFocus();
    await end();
    expect(startReview()).toHaveFocus();
  });

  it('Safari: goes to the Add button when the save fails and the learner waits', async () => {
    const { add, end } = await readyToAdd();
    safariClick(add);
    expect(main()).toHaveFocus();
    await end(true);
    expect(screen.getByRole('button', { name: 'Add 1 word' })).toHaveFocus();
  });

  it.each([
    ['succeeds', false],
    ['fails', true],
  ] as const)('Safari: stays where it is when the learner ticks a variation and the save %s', async (_name, fails) => {
    const { add, end } = await readyToAdd();
    safariClick(add);
    safariClick(screen.getAllByRole('checkbox')[1] as HTMLElement);
    expect(entryItem('chadar').querySelector('input')).toBeChecked();
    await end(fails);
    expect(main()).toHaveFocus();
  });

  it('Safari: stays where it is when the learner presses another button', async () => {
    const { add, end } = await readyToAdd();
    safariClick(add);
    // No button of the page only gets a click here: the others are disabled or move focus themselves.
    const other = document.createElement('button');
    main().append(other);
    safariClick(other);
    other.remove();
    await end();
    expect(main()).toHaveFocus();
  });

  it('Safari: stays on the tab when the learner visits the other tab before the save ends', async () => {
    const { add, end } = await readyToAdd();
    safariClick(add);
    safariClick(screen.getByRole('tab', { name: 'Paste or file' }));
    safariClick(screen.getByRole('tab', { name: 'Look up words' }));
    await end();
    expect(screen.getByRole('tab', { name: 'Look up words' })).toHaveFocus();
  });

  it('goes to Start review when Add is pressed with focus in the box and the learner waits', async () => {
    const { add, end } = await readyToAdd();
    box().focus();
    fireEvent.click(add);
    expect(box()).toHaveFocus();
    await end();
    expect(startReview()).toHaveFocus();
  });

  it('stays in the box when Add is pressed with focus there and the learner types on', async () => {
    const { add, end } = await readyToAdd();
    box().focus();
    fireEvent.click(add);
    fireEvent.input(box(), { target: { value: 'room, ca' } });
    expect(box()).toHaveValue('room, ca');
    await end();
    expect(box()).toHaveFocus();
  });

  it('goes to Start review when the disabled button reports focus again, as when the window comes back', async () => {
    const { add, end } = await readyToAdd();
    // Focus rests on <main>: jsdom drops it from a disabled button after a moment, and on <body>
    // the event would make no difference.
    safariClick(add);
    expect(add).toBeDisabled();
    fireEvent.focusIn(add);
    expect(main()).toHaveFocus();
    await end();
    expect(startReview()).toHaveFocus();
  });
});
