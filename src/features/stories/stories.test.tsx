import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, MemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addLearner, addWord, db, ensureDefaultLearner, listStories, listWords, saveStory } from '../../data/db';
import { buildStory } from '../../domain/stories';
import type { Story, Word, WordInput } from '../../domain/types';
import { ToastProvider } from '../../components/Toast';
import { AppStateProvider, useAppState } from '../../state/AppState';
import { whenIdle } from '../../state/busy';
import { StoriesPage } from './StoriesPage';
import { StoryView } from './StoryView';

// Original test words with full niqqud.
const SEFER = 'סֵפֶר'; // book (masculine noun)
const LIKHTOV = 'לִכְתֹּב'; // to write (verb, infinitive as stored)
const KOTEV = 'כּוֹתֵב'; // writes (masculine present)
const KOTEVET = 'כּוֹתֶבֶת'; // writes (feminine present)
const MEOD = 'מְאוֹד'; // very (adverb: fills no story frame)
const NO_STORY = 'Select a few nouns, verbs or adjectives first, then build a story.';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function input(hebrew: string, english: string, overrides: Partial<WordInput> = {}): WordInput {
  return { hebrew, english, partOfSpeech: 'noun', tags: [], ...overrides };
}

const BOOK = input(SEFER, 'book', { gender: 'masculine' });
const WRITE = input(LIKHTOV, 'to write', {
  partOfSpeech: 'verb',
  forms: { infinitive: LIKHTOV, presentMs: KOTEV, presentFs: KOTEVET },
  englishPresent3s: 'writes',
});

async function learnerId(): Promise<string> {
  return (await ensureDefaultLearner()).id;
}

/** Adds words in order with strictly increasing `createdAt` (one minute apart). */
async function addWordsInOrder(id: string, inputs: WordInput[]): Promise<Word[]> {
  const base = Date.parse('2026-01-01T00:00:00.000Z');
  const out: Word[] = [];
  for (const [i, w] of inputs.entries()) {
    const word = await addWord(id, w);
    const createdAt = new Date(base + i * 60_000).toISOString();
    await db.words.update(word.id, { createdAt });
    out.push({ ...word, createdAt });
  }
  return out;
}

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}

/** Renders the page in a plain MemoryRouter (no toast provider) at `entry`. */
async function renderStories(seedFn: () => number = () => 7, entry = '/') {
  const user = userEvent.setup();
  render(
    <AppStateProvider>
      <MemoryRouter initialEntries={[entry]}>
        <StoriesPage seedFn={seedFn} />
        <Where />
      </MemoryRouter>
    </AppStateProvider>,
  );
  await screen.findByRole('tablist', { name: 'Stories' });
  return user;
}

async function renderSaved(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = await renderStories(() => 7, '/?tab=saved');
  await screen.findByRole('heading', { name: 'Saved stories' });
  return user;
}

function where(): string {
  return screen.getByTestId('where').textContent ?? '';
}

function story(id: string, title: string, createdAt: string, learner: string): Story {
  return {
    id,
    learnerId: learner,
    title,
    lines: [{ hebrew: `יֵשׁ לְדָוִד ${SEFER}.`, english: 'David has a book.', wordIds: [], marks: [SEFER] }],
    wordIds: [],
    source: 'template',
    createdAt,
  };
}

function draftView(): HTMLElement {
  const panel = screen.getByRole('heading', { name: 'New story' }).closest('[role="tabpanel"]');
  if (!panel) throw new Error('missing New story panel');
  const view = panel.querySelector<HTMLElement>('.story-view');
  if (!view) throw new Error('no story shown');
  return view;
}

function lineHebrew(view: HTMLElement): string[] {
  return Array.from(view.querySelectorAll('.story-hebrew'), (el) => el.textContent ?? '');
}

function lineEnglish(view: HTMLElement): string[] {
  return Array.from(view.querySelectorAll('.story-english'), (el) => el.textContent ?? '');
}

function savedList(): HTMLElement {
  return screen.getByRole('list', { name: 'Saved stories' });
}

/** The saved-story items (not the story lines nested inside an opened story). */
function savedItems(): HTMLElement[] {
  return Array.from(savedList().querySelectorAll<HTMLElement>(':scope > .story-item'));
}

describe('StoriesPage: new story', () => {
  it('builds a story with the injected seed: Hebrew lines with learned words marked, English under each', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK, WRITE]);
    const seedFn = vi.fn(() => 7);
    const user = await renderStories(seedFn);

    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    expect(seedFn).toHaveBeenCalledTimes(1);

    const view = draftView();
    const hebrewEls = Array.from(view.querySelectorAll<HTMLElement>('.story-hebrew'));
    expect(hebrewEls.length).toBeGreaterThanOrEqual(4); // opening, noun, verb, closing
    for (const el of hebrewEls) {
      expect(el).toHaveAttribute('lang', 'he');
      expect(el).toHaveAttribute('dir', 'rtl');
    }
    // Every lang/dir element in the story comes from HebrewText (class "he").
    for (const el of view.querySelectorAll('[lang], [dir]')) expect(el).toHaveClass('he');

    const lines = Array.from(view.querySelectorAll<HTMLElement>('.story-line'));
    const english = lineEnglish(view);
    expect(english).toHaveLength(lines.length);

    const david = english[0] === 'This is a story about David.';
    expect(english[0]).toMatch(/^This is a story about (David|Ruth)\.$/);

    const nounLine = lines.find((l) => l.textContent?.includes('has a book.'));
    if (!nounLine) throw new Error('no noun line');
    const nounMarks = Array.from(nounLine.querySelectorAll('.story-hebrew mark'), (m) => m.textContent);
    expect(nounMarks).toEqual([SEFER]);

    const verbLine = lines.find((l) => l.textContent?.includes('writes every day.'));
    if (!verbLine) throw new Error('no verb line');
    const verbMarks = Array.from(verbLine.querySelectorAll('.story-hebrew mark'), (m) => m.textContent);
    // The full inflected present form is marked, not the stored infinitive.
    expect(verbMarks).toEqual([david ? KOTEV : KOTEVET]);
    expect(verbLine.querySelector('.story-hebrew')?.textContent).not.toContain(LIKHTOV);

    // The page shows exactly what the domain builder gives for that seed.
    const words = await listWords(id);
    const expected = buildStory(words, { seed: 7, learnerId: id, now: new Date(), id: 'x' });
    expect(lineHebrew(view)).toEqual(expected?.lines.map((l) => l.hebrew));
  });

  it('"Another version" builds again with a new seed', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK, WRITE]);
    const seedFn = vi.fn<() => number>().mockReturnValueOnce(1).mockReturnValueOnce(2);
    const user = await renderStories(seedFn);

    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    await user.click(screen.getByRole('button', { name: 'Another version' }));
    expect(seedFn).toHaveBeenCalledTimes(2);

    const words = await listWords(id);
    const second = buildStory(words, { seed: 2, learnerId: id, now: new Date(), id: 'x' });
    expect(lineHebrew(draftView())).toEqual(second?.lines.map((l) => l.hebrew));
  });

  it('scrolls the buttons and the result into view after each build, with or without a story', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK]);
    const scrolled: Element[] = [];
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      const user = await renderStories();
      const build = screen.getByRole('button', { name: 'Build a story' });
      expect(scrolled).toEqual([]);
      await user.click(build);
      expect(scrolled).toEqual([build.closest('.actions')]);
      await user.click(screen.getByRole('checkbox', { name: /book/ }));
      await user.click(build);
      expect(screen.getByText(NO_STORY)).toBeInTheDocument();
      expect(scrolled).toHaveLength(2);
    } finally {
      proto.scrollIntoView = before;
    }
  });

  it('"Hide English" hides and shows the English lines', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK]);
    const user = await renderStories();
    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    expect(lineEnglish(draftView()).length).toBeGreaterThan(0);

    await user.click(within(draftView()).getByRole('checkbox', { name: 'Hide English' }));
    expect(lineEnglish(draftView())).toEqual([]);
    expect(lineHebrew(draftView()).length).toBeGreaterThan(0);

    await user.click(within(draftView()).getByRole('checkbox', { name: 'Hide English' }));
    expect(lineEnglish(draftView()).length).toBeGreaterThan(0);
  });

  it('shows the help message when no selected word fills a story frame', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [input(MEOD, 'very', { partOfSpeech: 'adverb' })]);
    const user = await renderStories();

    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    expect(screen.getByText(NO_STORY)).toBeInTheDocument();
    expect(document.querySelector('.story-view')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save story' })).not.toBeInTheDocument();
  });

  it('builds only from the checked words (unchecking the only noun gives the help message)', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK]);
    const user = await renderStories();

    const box = screen.getByRole('checkbox', { name: /book/ });
    expect(box).toBeChecked();
    await user.click(box);
    expect(box).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    expect(screen.getByText(NO_STORY)).toBeInTheDocument();
  });

  it('preselects the 12 most recent words; older ones start unchecked', async () => {
    const id = await learnerId();
    const inputs = Array.from({ length: 13 }, (_, i) => input(`${SEFER} ${i}`, `book ${i}`, { gender: 'masculine' }));
    await addWordsInOrder(id, inputs); // "book 0" is the oldest
    await renderStories();

    const boxes = screen.getAllByRole('checkbox', { name: /book \d+/ });
    expect(boxes).toHaveLength(13);
    expect(boxes.filter((b) => (b as HTMLInputElement).checked)).toHaveLength(12);
    expect(screen.getByRole('checkbox', { name: /book 0$/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /book 1$/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /book 12$/ })).toBeChecked();
  });
});

describe('StoriesPage: saved stories', () => {
  it('saves a built story and lists it', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK, WRITE]);
    const user = await renderStories();

    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    await user.click(screen.getByRole('button', { name: 'Save story' }));

    expect(await screen.findByText('Story saved.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Saved' })).toBeDisabled();
    const stored = await listStories(id);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.source).toBe('template');
    await user.click(screen.getByRole('link', { name: 'See saved stories' }));
    expect(where()).toBe('/?tab=saved');
    expect(screen.getByRole('heading', { name: 'Saved stories' })).toHaveFocus();
    const items = await waitFor(() => {
      const found = savedItems();
      expect(found).toHaveLength(1);
      return found;
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(stored[0]?.title ?? '');
  });

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Cmd', { metaKey: true }],
    ['Shift', { shiftKey: true }],
    ['Alt', { altKey: true }],
    ['the middle button', { button: 1 }],
  ])('does not move focus to the saved heading after See saved stories is opened with %s', async (_name, init) => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK]);
    const user = await renderStories();
    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    await user.click(screen.getByRole('button', { name: 'Save story' }));
    expect(await screen.findByText('Story saved.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'See saved stories' }), init);
    expect(where()).toBe('/');
    await user.click(screen.getByRole('tab', { name: 'Saved' }));
    await waitFor(() => expect(savedItems()).toHaveLength(1));
    expect(screen.getByRole('heading', { name: 'Saved stories' })).not.toHaveFocus();
  });

  it('lists saved stories newest first with source badge and a locale date, and opens one in StoryView', async () => {
    const id = await learnerId();
    await saveStory(story('Older story', 'Older story', '2026-01-01T00:00:00.000Z', id));
    await saveStory({ ...story('Newer story', 'Newer story', '2026-02-01T00:00:00.000Z', id), source: 'pasted' });
    const user = await renderSaved();

    const items = savedItems();
    expect(items.map((li) => li.querySelector('.story-item-title')?.textContent)).toEqual([
      'Newer story',
      'Older story',
    ]);
    expect(within(items[0] as HTMLElement).getByText('pasted')).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText('built')).toBeInTheDocument();
    const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date('2026-01-01T00:00:00.000Z'));
    expect(items[1]).toHaveTextContent(date);

    const older = items[1] as HTMLElement;
    await user.click(within(older).getByRole('button', { name: 'Open' }));
    const view = older.querySelector<HTMLElement>('.story-view');
    if (!view) throw new Error('story not opened');
    expect(within(view).getByRole('heading', { name: 'Older story' })).toHaveClass('visually-hidden');
    expect(view.querySelector('.story-hebrew mark')?.textContent).toBe(SEFER);
    expect(lineEnglish(view)).toEqual(['David has a book.']);
    await user.click(within(older).getByRole('button', { name: 'Close' }));
    expect(older.querySelector('.story-view')).toBeNull();
  });

  it('shows an empty state with a link to the Build tab when nothing is saved', async () => {
    const user = await renderSaved();
    expect(screen.getByText('No saved stories yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Build a story' }));
    expect(where()).toBe('/?tab=build');
    expect(await screen.findByRole('heading', { name: 'New story' })).toBeInTheDocument();
  });

  it('deletes only after confirming: Keep story keeps it, Delete story removes it, toast and focus follow', async () => {
    const id = await learnerId();
    await saveStory(story('Older story', 'Older story', '2026-01-01T00:00:00.000Z', id));
    await saveStory(story('Newer story', 'Newer story', '2026-02-01T00:00:00.000Z', id));
    const confirm = vi.spyOn(window, 'confirm');
    const user = userEvent.setup();
    render(
      <AppStateProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={['/?tab=saved']}>
            <StoriesPage seedFn={() => 7} />
          </MemoryRouter>
        </ToastProvider>
      </AppStateProvider>,
    );
    await screen.findByRole('list', { name: 'Saved stories' });
    const older = savedItems()[1] as HTMLElement;

    await user.click(within(older).getByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete this story?' });
    expect(dialog).toHaveTextContent('Older story');
    await user.click(within(dialog).getByRole('button', { name: 'Keep story' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await listStories(id)).toHaveLength(2);
    expect(savedItems()).toHaveLength(2);

    await user.click(within(older).getByRole('button', { name: 'Delete' }));
    expect(await listStories(id)).toHaveLength(2); // opening the dialog deletes nothing
    await user.click(screen.getByRole('button', { name: 'Delete story' }));
    await waitFor(() => expect(savedItems()).toHaveLength(1));
    expect((await listStories(id)).map((s) => s.title)).toEqual(['Newer story']);
    expect(await screen.findByText('Deleted Older story')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Saved stories' })).toHaveFocus());
    expect(confirm).not.toHaveBeenCalled();
  });

  it('lets a draft be saved again after its saved copy is deleted', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK]);
    const user = await renderStories();
    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    await user.click(screen.getByRole('button', { name: 'Save story' }));
    expect(await screen.findByText('Story saved.')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'See saved stories' }));
    await waitFor(() => expect(savedItems()).toHaveLength(1));
    await user.click(within(savedItems()[0] as HTMLElement).getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Delete story' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Saved stories' })).not.toBeInTheDocument());
    await user.click(screen.getByRole('tab', { name: 'Build' }));
    expect(screen.queryByText('Story saved.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save story' })).toBeEnabled();
    expect(await listStories(id)).toEqual([]);
  });

  it('shows an alert and keeps the story when the delete fails', async () => {
    const id = await learnerId();
    await saveStory(story('Older story', 'Older story', '2026-01-01T00:00:00.000Z', id));
    const user = await renderSaved();
    vi.spyOn(db.stories, 'delete').mockRejectedValueOnce(new Error('disk full'));

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Delete story' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete the story');
    expect(await listStories(id)).toHaveLength(1);
    expect(savedItems()).toHaveLength(1);
  });

  it('shows an alert and keeps the draft when saving a built story fails', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK]);
    const user = await renderStories();
    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    vi.spyOn(db.stories, 'put').mockRejectedValueOnce(new Error('disk full'));

    await user.click(screen.getByRole('button', { name: 'Save story' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the story');
    expect(screen.queryByText('Story saved.')).not.toBeInTheDocument();
    expect(draftView()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save story' })).toBeEnabled();
    expect(await listStories(id)).toEqual([]);
  });
});

describe('StoriesPage: tabs and word picker', () => {
  it('shows Build, From AI chat and Saved; the URL holds the tab, replaces history and unknown means Build', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK]);
    const user = await renderStories(() => 7, '/?tab=bogus');
    const tabs = within(screen.getByRole('tablist', { name: 'Stories' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Build', 'From AI chat', 'Saved']);
    expect(screen.getByRole('tab', { name: 'Build' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: 'New story' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'From AI chat' }));
    expect(where()).toBe('/?tab=ai');
    expect(screen.getByRole('heading', { name: 'Use an AI chat' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Saved' }));
    expect(where()).toBe('/?tab=saved');
    expect(screen.getByRole('heading', { name: 'Saved stories' })).toBeInTheDocument();
  });

  it('a tab change replaces the history entry and passes preventScrollReset', async () => {
    const router = createMemoryRouter([{ path: '/', element: <StoriesPage seedFn={() => 7} /> }], {
      initialEntries: ['/'],
    });
    const spy = vi.spyOn(router, 'navigate');
    const user = userEvent.setup();
    render(
      <AppStateProvider>
        <RouterProvider router={router} />
      </AppStateProvider>,
    );
    await user.click(await screen.findByRole('tab', { name: 'Saved' }));
    await waitFor(() => expect(router.state.location.search).toBe('?tab=saved'));
    expect(spy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ replace: true, preventScrollReset: true }),
    );
    expect(router.state.historyAction).toBe('REPLACE');
    // Replaced, not pushed: there is no earlier entry to go back to.
    await act(() => router.navigate(-1));
    expect(router.state.location.search).toBe('?tab=saved');
  });

  it('keeps selection, the draft and pasted text when switching tabs', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK, WRITE]);
    const user = await renderStories();
    await user.click(screen.getByRole('checkbox', { name: /to write/ })); // deselect
    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    const hebrew = lineHebrew(draftView());

    await user.click(screen.getByRole('tab', { name: 'From AI chat' }));
    expect(screen.getByRole('checkbox', { name: /to write/ })).not.toBeChecked();
    await user.type(screen.getByRole('textbox', { name: 'Paste a story' }), 'draft text');
    await user.click(screen.getByRole('tab', { name: 'Saved' }));
    await user.click(screen.getByRole('tab', { name: 'From AI chat' }));
    expect(screen.getByRole('textbox', { name: 'Paste a story' })).toHaveValue('draft text');
    await user.click(screen.getByRole('tab', { name: 'Build' }));
    expect(lineHebrew(draftView())).toEqual(hebrew);
    expect(screen.getByRole('checkbox', { name: /to write/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /book/ })).toBeChecked();
    expect(screen.getByText('(1 selected)')).toBeInTheDocument();
  });

  it('filters words like the Words search and Select all / Select none act on the shown words', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK, WRITE, input(MEOD, 'very', { partOfSpeech: 'adverb' })]);
    const user = await renderStories();
    expect(screen.getByText('(3 selected)')).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Filter words' }), 'ספר'); // no niqqud
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.getByRole('checkbox', { name: /book/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Select none' }));
    expect(screen.getByText('(2 selected)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByText('(3 selected)')).toBeInTheDocument();

    await user.clear(screen.getByRole('searchbox', { name: 'Filter words' }));
    await user.type(screen.getByRole('searchbox', { name: 'Filter words' }), 'WRITE');
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Select none' }));
    expect(screen.getByText('(2 selected)')).toBeInTheDocument();

    // The same picker, with the same filter and selection, shows on From AI chat.
    await user.click(screen.getByRole('tab', { name: 'From AI chat' }));
    expect(screen.getByRole('searchbox', { name: 'Filter words' })).toHaveValue('WRITE');
    expect(screen.getByText('(2 selected)')).toBeInTheDocument();
  });

  it('filters words by transliteration', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [{ ...BOOK, transliteration: 'sefer' }, WRITE]);
    const user = await renderStories();
    await user.type(screen.getByRole('searchbox', { name: 'Filter words' }), 'SEF');
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.getByRole('checkbox', { name: /book/ })).toBeInTheDocument();
  });

  it('shows "You have no words yet." with an Add a word link on Build and From AI chat; pasting still works', async () => {
    const id = await learnerId();
    const user = await renderStories();
    expect(screen.getByText('You have no words yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a word' })).toHaveAttribute('href', '/words/new');
    await user.click(screen.getByRole('tab', { name: 'From AI chat' }));
    expect(screen.getByText('You have no words yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a word' })).toBeInTheDocument();

    await user.click(screen.getByRole('textbox', { name: 'Paste a story' }));
    await user.paste(`${SEFER} טוֹב.\nThe book is good.`);
    await user.click(screen.getByRole('button', { name: 'Save pasted story' }));
    expect(await screen.findByText('Pasted story saved.')).toBeInTheDocument();
    expect(await listStories(id)).toHaveLength(1);
  });
});

describe('StoriesPage: AI chat', () => {
  it('"Copy AI prompt" copies a prompt with every selected word and shows "Prompt copied"', async () => {
    const id = await learnerId();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await addWordsInOrder(id, [BOOK, WRITE, input(MEOD, 'very', { partOfSpeech: 'adverb' })]);
    const user = await renderStories(() => 7, '/?tab=ai');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    await user.click(screen.getByRole('checkbox', { name: /very/ })); // leave "very" out
    await user.click(screen.getByRole('button', { name: 'Copy AI prompt' }));

    expect(writeText).toHaveBeenCalledTimes(1);
    const prompt = writeText.mock.calls[0]?.[0] ?? '';
    for (const text of [SEFER, 'book', LIKHTOV, 'to write']) expect(prompt).toContain(text);
    expect(prompt).not.toContain(MEOD);
    expect(await screen.findByText('Prompt copied')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows the prompt in a read-only textarea when copying fails', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK]);
    const user = await renderStories(() => 7, '/?tab=ai');
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));

    await user.click(screen.getByRole('button', { name: 'Copy AI prompt' }));

    const box = await screen.findByRole('textbox', { name: /Copy the prompt from here/ });
    expect(box).toHaveAttribute('readonly');
    expect((box as HTMLTextAreaElement).value).toContain(SEFER);
    expect(screen.queryByText('Prompt copied')).not.toBeInTheDocument();
  });

  it('saves a pasted story with each English line paired to its Hebrew line', async () => {
    const id = await learnerId();
    const [book] = await addWordsInOrder(id, [BOOK]);
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const user = await renderStories(() => 7, '/?tab=ai');

    const pasted = [
      `לְרוּת יֵשׁ ${SEFER} חָדָשׁ.`,
      'Ruth has a new book.',
      '',
      'הַסֵּפֶר עַל הַיָּם.',
      'The book is about the sea.',
    ].join('\n');
    const box = screen.getByRole('textbox', { name: 'Paste a story' });
    await user.click(box);
    await user.paste(pasted);
    await user.click(screen.getByRole('button', { name: 'Save pasted story' }));

    expect(await screen.findByText('Pasted story saved.')).toBeInTheDocument();
    expect(box).toHaveValue('');

    const stored = await listStories(id);
    expect(stored).toHaveLength(1);
    const story = stored[0] as Story;
    expect(story.source).toBe('pasted');
    expect(story.lines.map((l) => [l.hebrew, l.english])).toEqual([
      [`לְרוּת יֵשׁ ${SEFER} חָדָשׁ.`, 'Ruth has a new book.'],
      ['הַסֵּפֶר עַל הַיָּם.', 'The book is about the sea.'],
    ]);
    expect(story.wordIds).toEqual([book?.id]);

    // The saved story opens in the list with English under each Hebrew line.
    // The list refills after the message appears, so wait for the saved item.
    await user.click(screen.getByRole('link', { name: 'See saved stories' }));
    await waitFor(() => expect(savedItems()).toHaveLength(1));
    const [item] = savedItems();
    if (!item) throw new Error('no saved story');
    const view = item.querySelector<HTMLElement>('.story-view');
    if (!view) throw new Error('pasted story not opened');
    expect(lineEnglish(view)).toEqual(['Ruth has a new book.', 'The book is about the sea.']);
    expect(Array.from(view.querySelectorAll('mark'), (m) => m.textContent)).toEqual([SEFER, 'הַסֵּפֶר']);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not save pasted text without Hebrew lines', async () => {
    const id = await learnerId();
    const user = await renderStories(() => 7, '/?tab=ai');
    await user.type(screen.getByRole('textbox', { name: 'Paste a story' }), 'Just English here.');
    await user.click(screen.getByRole('button', { name: 'Save pasted story' }));

    expect(await screen.findByText(/No Hebrew lines found/)).toBeInTheDocument();
    expect(await listStories(id)).toEqual([]);
  });
});

describe('StoriesPage: failed pasted save', () => {
  it('shows an alert beside the button and keeps the pasted text when saving fails', async () => {
    const id = await learnerId();
    const user = await renderStories(() => 7, '/?tab=ai');
    vi.spyOn(db.stories, 'put').mockRejectedValueOnce(new Error('disk full'));
    const box = screen.getByRole('textbox', { name: 'Paste a story' });
    await user.click(box);
    await user.paste(`${SEFER} טוֹב.\nThe book is good.`);
    await user.click(screen.getByRole('button', { name: 'Save pasted story' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the story');
    expect(box).toHaveValue(`${SEFER} טוֹב.\nThe book is good.`);
    expect(screen.queryByText('Pasted story saved.')).not.toBeInTheDocument();
    expect(await listStories(id)).toEqual([]);
  });
});

describe('StoryView', () => {
  it('Hide English is one label around its checkbox, so the whole label is the tap target', () => {
    const s = story('s', 'T', '2026-01-01T00:00:00.000Z', 'l');
    render(<StoryView story={s} />);
    const box = screen.getByRole('checkbox', { name: 'Hide English' });
    expect(box.closest('label')).toHaveTextContent('Hide English');
  });

  it('names the story "Story: <title>" from text on the page, not from an attribute', () => {
    const s = story('s', 'My title', '2026-01-01T00:00:00.000Z', 'l');
    const { container } = render(<StoryView story={s} />);
    expect(screen.getByRole('article', { name: 'Story: My title' })).toBeInTheDocument();
    expect(container.querySelector('[aria-label]')).toBeNull();
  });

  it('passes line.marks to HebrewText (no re-matching) and renders the title', () => {
    const story: Story = {
      id: 's1',
      learnerId: 'l1',
      title: 'A test story',
      lines: [
        // The mark is a substring the learner never typed as a word: it is highlighted as given.
        { hebrew: `רוּת ${KOTEVET} כָּל יוֹם.`, english: 'Ruth writes every day.', wordIds: ['w1'], marks: [KOTEVET] },
        { hebrew: `זֶה ${SEFER}.`, english: '', wordIds: [], marks: [] },
      ],
      wordIds: ['w1'],
      source: 'pasted',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    render(<StoryView story={story} />);

    expect(screen.getByRole('heading', { level: 2, name: 'A test story' })).toBeInTheDocument();
    const hebrew = document.querySelectorAll('.story-hebrew');
    expect(hebrew).toHaveLength(2);
    expect(hebrew[0]?.querySelector('mark')?.textContent).toBe(KOTEVET);
    expect(hebrew[1]?.querySelector('mark')).toBeNull();
    // An empty English line is not rendered.
    expect(lineEnglish(document.body)).toEqual(['Ruth writes every day.']);
  });
});

describe('StoriesPage: learner switch', () => {
  function Switch({ to }: { to: string }) {
    const { switchLearner } = useAppState();
    return (
      <button type="button" onClick={() => void switchLearner(to)}>
        Switch now
      </button>
    );
  }

  async function renderWithSwitch(entry: string, words: WordInput[] = []) {
    const user = userEvent.setup();
    const me = await ensureDefaultLearner();
    await addWordsInOrder(me.id, words);
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    render(
      <AppStateProvider>
        <MemoryRouter initialEntries={[entry]}>
          <Switch to={dana.id} />
          <StoriesPage seedFn={() => 7} />
        </MemoryRouter>
      </AppStateProvider>,
    );
    await screen.findByRole('tablist', { name: 'Stories' });
    return { user, me, dana };
  }

  it('"Pasted story saved." and the other messages about the old learner are gone after a switch', async () => {
    const { user } = await renderWithSwitch('/?tab=ai');
    await user.type(screen.getByRole('textbox', { name: 'Paste a story' }), 'Just English here.');
    await user.click(screen.getByRole('button', { name: 'Save pasted story' }));
    expect(await screen.findByText(/No Hebrew lines found/)).toBeInTheDocument();

    await user.clear(screen.getByRole('textbox', { name: 'Paste a story' }));
    await user.paste(`${SEFER} טוֹב.\nThe book is good.`);
    await user.click(screen.getByRole('button', { name: 'Save pasted story' }));
    expect(await screen.findByText('Pasted story saved.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Switch now' }));
    await waitFor(() => expect(screen.queryByText('Pasted story saved.')).not.toBeInTheDocument());
    expect(screen.queryByRole('link', { name: 'See saved stories' })).not.toBeInTheDocument();
    expect(screen.queryByText(/No Hebrew lines found/)).not.toBeInTheDocument();
  });

  it('the build message is gone after a switch', async () => {
    const { user } = await renderWithSwitch('/', [BOOK, WRITE]);
    await user.click(await screen.findByRole('button', { name: 'Select none' }));
    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    expect(await screen.findByText(NO_STORY)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Switch now' }));
    expect(await screen.findByText('You have no words yet.')).toBeInTheDocument();
    expect(screen.queryByText(NO_STORY)).not.toBeInTheDocument();
  });

  it('a failed save of the old learner is gone after a switch', async () => {
    const { user, dana } = await renderWithSwitch('/', [BOOK, WRITE]);
    await addWord(dana.id, BOOK);
    await user.click(await screen.findByRole('button', { name: 'Build a story' }));
    vi.spyOn(db.stories, 'put').mockRejectedValueOnce(new Error('disk full'));
    await user.click(screen.getByRole('button', { name: 'Save story' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Switch now' }));
    expect(await screen.findByText('(1 selected)')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('"Prompt copied" is gone after a switch', async () => {
    const { user } = await renderWithSwitch('/?tab=ai', [BOOK, WRITE]);
    await user.click(await screen.findByRole('button', { name: 'Copy AI prompt' }));
    expect(await screen.findByText('Prompt copied')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Switch now' }));
    expect(await screen.findByText('You have no words yet.')).toBeInTheDocument();
    expect(screen.queryByText('Prompt copied')).not.toBeInTheDocument();
  });
});

async function settleBusy() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('an update waits for the stories screen', () => {
  it('holds back whenIdle while story text is pasted, and releases it once it is saved', async () => {
    await learnerId();
    const user = await renderStories(() => 7, '/?tab=ai');
    const early = vi.fn();
    whenIdle(early);
    await settleBusy();
    expect(early).toHaveBeenCalledTimes(1);

    const box = screen.getByRole('textbox', { name: 'Paste a story' });
    await user.click(box);
    await user.paste(`${SEFER} טוֹב.\nThe book is good.`);
    const idle = vi.fn();
    whenIdle(idle);
    await settleBusy();
    expect(idle).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Save pasted story' }));
    await screen.findByText('Pasted story saved.');
    await waitFor(() => expect(idle).toHaveBeenCalledTimes(1));
  });

  it('holds back whenIdle while a built story is not saved, and releases it once it is saved', async () => {
    const id = await learnerId();
    await addWordsInOrder(id, [BOOK, WRITE]);
    const user = await renderStories();
    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    const idle = vi.fn();
    whenIdle(idle);
    await settleBusy();
    expect(idle).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Save story' }));
    await screen.findByRole('button', { name: 'Saved' });
    await waitFor(() => expect(idle).toHaveBeenCalledTimes(1));
  });
});
