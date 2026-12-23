// End-to-end learner flows across screens: the whole <App router="memory" /> with
// fake-indexeddb (tests/setup.ts) and user-event. No network: nothing here fetches.

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { addWord, db, ensureDefaultLearner, listStories } from '../src/data/db';
import { openAccountMenu } from './helpers/accountMenu';

// Original test words with full niqqud.
const KATAV = 'כָּתַב'; // he wrote / to write (seed verb of the root כתב)
const BAYIT = 'בַּיִת'; // house (masculine noun, not in the seed list)
const MIKHTAV = 'מִכְתָּב'; // letter (seed noun of the root כתב)
const KOTEV = 'כּוֹתֵב'; // writes (masculine present, from the seed verb)
const SEFER = 'סֵפֶר'; // book (second word of the add-another flow)
const KOTEVET = 'כּוֹתֶבֶת'; // writes (feminine present, from the seed verb)
const ROOT_KTV = 'כ־ת־ב';

const NO_WORDS = 'No words yet. Add the words you learned today.';
const NO_ROOTS = 'No roots yet. Give a word a root and it shows here.';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function banner(): HTMLElement {
  return screen.getByRole('banner');
}

function nav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Main' });
}

/** Waits until the header shows the learner `name`. */
async function waitLearner(name: string) {
  await within(banner()).findByText(name, { selector: 'bdi' });
}

async function go(user: UserEvent, label: 'Words' | 'Review' | 'Roots' | 'Stories' | 'Settings') {
  await user.click(within(nav()).getByRole('link', { name: label }));
  await screen.findByRole('heading', { level: 1, name: label });
}

/** Opens "Add word", fills the given fields, saves, and waits for the Words list. */
async function addWordThroughForm(
  user: UserEvent,
  fields: { hebrew: string; english?: string; gender?: 'masculine' | 'feminine'; useSeed?: boolean },
) {
  await user.click(screen.getByRole('link', { name: 'Add word' }));
  await screen.findByRole('heading', { level: 1, name: 'Add word' });
  await user.type(screen.getByRole('textbox', { name: 'Hebrew' }), fields.hebrew);
  if (fields.useSeed) {
    await user.click(await screen.findByRole('button', { name: 'Use these details' }));
  }
  if (fields.english !== undefined) {
    await user.type(screen.getByRole('textbox', { name: 'English' }), fields.english);
  }
  if (fields.gender !== undefined) {
    // Gender lives under "More details".
    await user.click(screen.getByText('More details', { selector: 'summary' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Gender' }), fields.gender);
  }
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByRole('heading', { level: 1, name: 'Words' });
}

/** Hebrew text of each word in the Words list, in list order. */
function wordListHebrew(): string[] {
  return Array.from(document.querySelectorAll('.word-list .word-hebrew'), (el) => el.textContent ?? '');
}

/** The list item in "Words from this root" whose Hebrew is exactly `hebrew`. */
function seedItem(hebrew: string): HTMLElement {
  const list = screen.getByRole('list', { name: 'Words from this root' });
  const item = within(list)
    .getAllByRole('listitem')
    .find((li) => li.querySelector('.seed-hebrew')?.textContent === hebrew);
  if (!item) throw new Error(`no seed item for ${hebrew}`);
  return item;
}

/** The story shown in the "New story" section (the unsaved draft). */
function draftView(): HTMLElement {
  const section = screen.getByRole('heading', { name: 'New story' }).closest('section');
  const view = section?.querySelector<HTMLElement>('.story-view');
  if (!view) throw new Error('no draft story shown');
  return view;
}

describe('learner journey across screens', () => {
  it('adds words, explores a root, reviews a card, builds and saves a story', async () => {
    const user = userEvent.setup();
    render(<App router="memory" />);
    expect(await screen.findByText(NO_WORDS)).toBeInTheDocument();
    await waitLearner('Me');

    // --- Words: the seed verb with "Use these details", then a noun typed by hand.
    await addWordThroughForm(user, { hebrew: KATAV, useSeed: true });
    expect(await screen.findByText('1 word')).toBeInTheDocument();
    await addWordThroughForm(user, { hebrew: BAYIT, english: 'house', gender: 'masculine' });
    expect(await screen.findByText('2 words')).toBeInTheDocument();
    expect(wordListHebrew().sort()).toEqual([BAYIT, KATAV].sort());
    // "Use these details" filled the English and root from the seed list.
    const katavItem = screen.getByText(KATAV, { selector: '.word-hebrew' }).closest('li') as HTMLElement;
    expect(within(katavItem).getByText('to write')).toBeInTheDocument();
    const rootChip = katavItem.querySelector('a.root-chip');
    expect(rootChip?.textContent).toBe(`Root ${ROOT_KTV}`);
    expect(decodeURI(rootChip?.getAttribute('href') ?? '')).toBe('/roots/כתב');

    // --- Roots: only the verb has a root, so כ־ת־ב shows with a count of 1.
    await go(user, 'Roots');
    const yourRoots = await screen.findByRole('list', { name: 'Your roots' });
    expect(within(yourRoots).getAllByRole('listitem').map((li) => li.textContent)).toEqual([`${ROOT_KTV}1 word`]);

    // --- Root page: add מִכְתָּב from the built-in family.
    await user.click(within(yourRoots).getByRole('link'));
    expect(await screen.findByRole('heading', { level: 2, name: ROOT_KTV })).toBeInTheDocument();
    await within(seedItem(MIKHTAV)).findByRole('button', { name: 'Add to my words' });
    expect(within(seedItem(KATAV)).getByText('Learned')).toBeInTheDocument();
    await user.click(within(seedItem(MIKHTAV)).getByRole('button', { name: 'Add to my words' }));
    expect(await within(seedItem(MIKHTAV)).findByText('Learned')).toBeInTheDocument();
    const yourWords = screen.getByRole('list', { name: 'Your words' });
    expect(within(yourWords).getByText(MIKHTAV)).toBeInTheDocument();
    expect(within(yourWords).getByText(KATAV)).toBeInTheDocument();

    // Back on Roots the count follows: 2 words with כ־ת־ב.
    await go(user, 'Roots');
    const rootsAfter = await screen.findByRole('list', { name: 'Your roots' });
    expect(await within(rootsAfter).findByText('2 words')).toBeInTheDocument();

    // --- Review: 3 words in 2 directions are 6 due cards; grade the first Good.
    await go(user, 'Review');
    expect(await screen.findByText('1 of 6')).toBeInTheDocument();
    const gradedAt = Date.now();
    // Precondition: every review state is due now.
    const before = await db.reviews.toArray();
    expect(before).toHaveLength(6);
    expect(before.every((r) => Date.parse(r.dueAt) <= gradedAt)).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(within(screen.getByRole('group', { name: 'Grade' })).getByRole('button', { name: 'Good' }));
    expect(await screen.findByText('2 of 6')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show answer' })).toBeInTheDocument();
    // The graded card is no longer due: exactly one state moved into the future.
    const after = await db.reviews.toArray();
    expect(after.filter((r) => Date.parse(r.dueAt) > gradedAt)).toHaveLength(1);

    // --- Stories: build with a deterministic seed, see marks, save, see it listed.
    await go(user, 'Stories');
    expect(await screen.findByText('(3 selected)')).toBeInTheDocument();
    // Stories opens on Build; the Saved tab starts empty.
    expect(screen.getByRole('tab', { name: 'Build', selected: true })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Saved' }));
    expect(await screen.findByText('No saved stories yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Build' }));
    // StoriesPage's default seed is Math.floor(Math.random() * 2 ** 31).
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    const view = draftView();
    expect(random).toHaveBeenCalled();
    random.mockRestore();

    const lines = Array.from(view.querySelectorAll('.story-hebrew'), (el) => el.textContent ?? '');
    // Seed 2 ** 30 picks Ruth, so the verb takes its feminine present form.
    expect(lines[0]).toBe('זֶה סִפּוּר עַל רוּת.');
    expect(lines).toHaveLength(5);
    expect(lines).toContain(`רוּת ${KOTEVET} כָּל יוֹם.`);
    expect(lines).not.toContain(`רוּת ${KOTEV} כָּל יוֹם.`);
    const marks = Array.from(view.querySelectorAll('.story-hebrew mark'), (m) => m.textContent ?? '');
    // Both nouns and the verb's present form are marked.
    expect([...marks].sort()).toEqual([BAYIT, MIKHTAV, KOTEVET].sort());
    const bayitMark = Array.from(view.querySelectorAll('mark')).find((m) => m.textContent === BAYIT);
    expect(bayitMark?.closest('.story-hebrew')).toHaveAttribute('lang', 'he');
    const title = view.querySelector('.story-title')?.textContent ?? '';
    expect(title).toMatch(/^Ruth and (?:house|letter|write)/);

    await user.click(screen.getByRole('button', { name: 'Save story' }));
    expect(await screen.findByText('Story saved.')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'See saved stories' }));
    expect(screen.getByRole('tab', { name: 'Saved', selected: true })).toBeInTheDocument();
    const saved = await screen.findByRole('list', { name: 'Saved stories' });
    const items = within(saved).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(within(items[0] as HTMLElement).getByText(title)).toBeInTheDocument();
    expect(within(items[0] as HTMLElement).getByText('built')).toBeInTheDocument();
    const me = await ensureDefaultLearner();
    const stored = await listStories(me.id);
    expect(stored.map((s) => s.title)).toEqual([title]);
    expect(stored[0]?.lines.map((l) => l.hebrew)).toEqual(lines);
  });

  it("keeps learners apart: a new learner's Words and Roots are empty", async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, { hebrew: KATAV, english: 'to write', partOfSpeech: 'verb', root: 'כתב', tags: [] });
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLearner('Me');

    // Precondition: the default learner has a word and a root.
    expect(await screen.findByText('1 word')).toBeInTheDocument();
    await go(user, 'Roots');
    const myRoots = await screen.findByRole('list', { name: 'Your roots' });
    expect(within(myRoots).getByText(ROOT_KTV)).toBeInTheDocument();

    // Add learner "Wife" in Settings and switch to her profile.
    await go(user, 'Settings');
    await user.type(screen.getByRole('textbox', { name: 'New learner name' }), 'Wife');
    await user.click(screen.getByRole('button', { name: 'Add learner' }));
    expect(await screen.findByText('Wife', { selector: '.notice bdi' })).toBeInTheDocument();
    const switcher = await openAccountMenu(user);
    await within(switcher).findByRole('option', { name: 'Wife' });
    await user.selectOptions(switcher, 'Wife');
    await waitLearner('Wife');

    await go(user, 'Words');
    expect(await screen.findByText(NO_WORDS)).toBeInTheDocument();
    expect(screen.queryByText(KATAV)).not.toBeInTheDocument();

    await go(user, 'Roots');
    expect(await screen.findByText(NO_ROOTS)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Your roots' })).not.toBeInTheDocument();

    // Switching back shows the first learner's word again: nothing was lost.
    await user.selectOptions(await openAccountMenu(user), 'Me');
    await waitLearner('Me');
    await go(user, 'Words');
    expect(await screen.findByText('1 word')).toBeInTheDocument();
    expect(wordListHebrew()).toEqual([KATAV]);
  });

  it('keeps the words after the app is reloaded (IndexedDB persistence)', async () => {
    const user = userEvent.setup();
    const first = render(<App router="memory" />);
    expect(await screen.findByText(NO_WORDS)).toBeInTheDocument();
    await waitLearner('Me');
    await addWordThroughForm(user, { hebrew: BAYIT, english: 'house', gender: 'masculine' });
    await addWordThroughForm(user, { hebrew: KATAV, useSeed: true });
    expect(await screen.findByText('2 words')).toBeInTheDocument();

    // Reload: unmount, close the database, and load the app modules afresh, as a page reload does.
    first.unmount();
    cleanup();
    db.close();
    expect(screen.queryByText('2 words')).not.toBeInTheDocument();
    vi.resetModules();
    const { App: ReloadedApp } = await import('../src/App');
    const { db: reloadedDb } = await import('../src/data/db');
    // Precondition: the reloaded app uses a new database connection, not the closed one.
    expect(reloadedDb).not.toBe(db);
    try {
      render(<ReloadedApp router="memory" />);
      expect(await screen.findByText('2 words')).toBeInTheDocument();
      expect(wordListHebrew().sort()).toEqual([BAYIT, KATAV].sort());
      const bayitItem = screen.getByText(BAYIT, { selector: '.word-hebrew' }).closest('li') as HTMLElement;
      expect(within(bayitItem).getByText('house')).toBeInTheDocument();
    } finally {
      cleanup();
      reloadedDb.close();
    }
  });

  it('adds two words with "Save and add another", reviews every due card and ends caught up', async () => {
    const user = userEvent.setup();
    render(<App router="memory" />);
    expect(await screen.findByText(NO_WORDS)).toBeInTheDocument();
    await waitLearner('Me');
    expect(screen.queryByRole('link', { name: 'Start review' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Add word' }));
    await screen.findByRole('heading', { level: 1, name: 'Add word' });
    const hebrew = screen.getByRole('textbox', { name: 'Hebrew' });
    const english = screen.getByRole('textbox', { name: 'English' });

    // A second "Save and add another" within half a second is ignored as a double tap,
    // so the clock the form reads is moved on instead of waiting.
    const realNow = Date.now.bind(Date);
    let skew = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skew);

    await user.type(hebrew, BAYIT);
    await user.type(english, 'house');
    await user.click(screen.getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(hebrew).toHaveValue(''));
    expect(english).toHaveValue('');
    expect(screen.getByRole('heading', { level: 1, name: 'Add word' })).toBeInTheDocument();
    expect(await db.words.count()).toBe(1);

    skew = 10_000;
    await user.type(hebrew, SEFER);
    await user.type(english, 'book');
    await user.click(screen.getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(hebrew).toHaveValue(''));
    expect(await db.words.count()).toBe(2);
    vi.mocked(Date.now).mockRestore();

    // Words: 2 words in 2 directions are 4 due cards.
    await go(user, 'Words');
    expect(await screen.findByText('2 words')).toBeInTheDocument();
    expect(wordListHebrew().sort()).toEqual([BAYIT, SEFER].sort());
    expect(await screen.findByText('4 cards due')).toBeInTheDocument();
    expect(screen.queryByText('All caught up. Nothing is due right now.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Start review' }));
    await screen.findByRole('heading', { level: 1, name: 'Review' });
    for (let n = 1; n <= 4; n += 1) {
      expect(await screen.findByText(`${n} of 4`)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show answer' }));
      await user.click(within(screen.getByRole('group', { name: 'Grade' })).getByRole('button', { name: 'Good' }));
    }
    expect(await screen.findByRole('heading', { level: 2, name: 'Session done' })).toBeInTheDocument();
    expect(screen.getByText('You reviewed 4 cards.')).toBeInTheDocument();
    expect(screen.getByText('Good: 4')).toBeInTheDocument();
    const states = await db.reviews.toArray();
    expect(states).toHaveLength(4);
    expect(states.every((r) => Date.parse(r.dueAt) > Date.now())).toBe(true);

    await user.click(screen.getByRole('link', { name: 'Back to your words' }));
    await screen.findByRole('heading', { level: 1, name: 'Words' });
    expect(await screen.findByText('All caught up. Nothing is due right now.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Start review' })).not.toBeInTheDocument();
    expect(screen.queryByText(/cards? due/)).not.toBeInTheDocument();
  });

  it('asks before leaving the word form with typed text: Stay keeps it, Leave goes and saves nothing', async () => {
    const user = userEvent.setup();
    render(<App router="memory" />);
    expect(await screen.findByText(NO_WORDS)).toBeInTheDocument();
    await waitLearner('Me');
    await user.click(screen.getByRole('link', { name: 'Add word' }));
    await screen.findByRole('heading', { level: 1, name: 'Add word' });
    await user.type(screen.getByRole('textbox', { name: 'Hebrew' }), BAYIT);

    // First press: the box opens and the answer is Stay.
    await user.click(within(nav()).getByRole('link', { name: 'Review' }));
    let dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    await user.click(within(dialog).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 1, name: 'Add word' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Review' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Hebrew' })).toHaveValue(BAYIT);

    // Second press: the answer is Leave.
    await user.click(within(nav()).getByRole('link', { name: 'Review' }));
    dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    await user.click(within(dialog).getByRole('button', { name: 'Leave' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Review' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Add word' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await db.words.count()).toBe(0);
    expect(await db.reviews.count()).toBe(0);
  });
});
