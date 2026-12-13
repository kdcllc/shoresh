// End-to-end import flow across screens: the whole <App router="memory" /> with
// fake-indexeddb (tests/setup.ts) and user-event. The learner pastes a Pealim-style
// dictionary table, previews it, imports it, and finds the words on Words, Roots and
// Review. No network: nothing here fetches, and the fixture is short and hand-written.

import { render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { db, listLearners, listWords } from '../src/data/db';
import type { ReviewDirection } from '../src/domain/types';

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
