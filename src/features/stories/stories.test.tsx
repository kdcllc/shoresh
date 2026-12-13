import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addWord, db, ensureDefaultLearner, listStories, listWords, saveStory } from '../../data/db';
import { buildStory } from '../../domain/stories';
import type { Story, Word, WordInput } from '../../domain/types';
import { AppStateProvider } from '../../state/AppState';
import { StoriesPage } from './StoriesPage';
import { StoryView } from './StoryView';

// Original test words with full niqqud.
const SEFER = 'סֵפֶר'; // book (masculine noun)
const LIKHTOV = 'לִכְתֹּב'; // to write (verb, infinitive as stored)
const KOTEV = 'כּוֹתֵב'; // writes (masculine present)
const KOTEVET = 'כּוֹתֶבֶת'; // writes (feminine present)
const MEOD = 'מְאוֹד'; // very (adverb: fills no story frame)
const NO_STORY = 'Add a few nouns, verbs or adjectives first, then build a story.';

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

async function renderStories(seedFn: () => number = () => 7) {
  const user = userEvent.setup();
  render(
    <AppStateProvider>
      <MemoryRouter>
        <StoriesPage seedFn={seedFn} />
      </MemoryRouter>
    </AppStateProvider>,
  );
  await screen.findByRole('heading', { name: 'New story' });
  return user;
}

function draftView(): HTMLElement {
  const section = screen.getByRole('heading', { name: 'New story' }).closest('section');
  if (!section) throw new Error('missing New story section');
  const view = section.querySelector<HTMLElement>('.story-view');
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
    expect(screen.getByText('No saved stories yet.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Build a story' }));
    await user.click(screen.getByRole('button', { name: 'Save story' }));

    expect(await screen.findByText('Story saved.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Saved' })).toBeDisabled();
    const stored = await listStories(id);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.source).toBe('template');
    const items = await waitFor(() => {
      const found = savedItems();
      expect(found).toHaveLength(1);
      return found;
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(stored[0]?.title ?? '');
  });

  it('lists saved stories newest first, opens one in StoryView and deletes after confirm', async () => {
    const id = await learnerId();
    const story = (title: string, createdAt: string): Story => ({
      id: title,
      learnerId: id,
      title,
      lines: [{ hebrew: `יֵשׁ לְדָוִד ${SEFER}.`, english: 'David has a book.', wordIds: [], marks: [SEFER] }],
      wordIds: [],
      source: 'template',
      createdAt,
    });
    await saveStory(story('Older story', '2026-01-01T00:00:00.000Z'));
    await saveStory(story('Newer story', '2026-02-01T00:00:00.000Z'));
    const user = await renderStories();

    const items = savedItems();
    expect(items.map((li) => li.querySelector('.story-item-title')?.textContent)).toEqual([
      'Newer story',
      'Older story',
    ]);

    const older = items[1] as HTMLElement;
    await user.click(within(older).getByRole('button', { name: 'Open' }));
    const view = older.querySelector<HTMLElement>('.story-view');
    if (!view) throw new Error('story not opened');
    expect(within(view).getByRole('heading', { name: 'Older story' })).toBeInTheDocument();
    expect(view.querySelector('.story-hebrew mark')?.textContent).toBe(SEFER);
    expect(lineEnglish(view)).toEqual(['David has a book.']);

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await user.click(within(older).getByRole('button', { name: 'Delete' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(await listStories(id)).toHaveLength(2);

    await user.click(within(older).getByRole('button', { name: 'Delete' }));
    expect(confirm).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(savedItems()).toHaveLength(1));
    expect((await listStories(id)).map((s) => s.title)).toEqual(['Newer story']);
  });
});

describe('StoriesPage: AI chat', () => {
  it('"Copy AI prompt" copies a prompt with every selected word and shows "Prompt copied"', async () => {
    const id = await learnerId();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await addWordsInOrder(id, [BOOK, WRITE, input(MEOD, 'very', { partOfSpeech: 'adverb' })]);
    const user = await renderStories();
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
    const user = await renderStories();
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
    const user = await renderStories();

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
    const user = await renderStories();
    await user.type(screen.getByRole('textbox', { name: 'Paste a story' }), 'Just English here.');
    await user.click(screen.getByRole('button', { name: 'Save pasted story' }));

    expect(await screen.findByText(/No Hebrew lines found/)).toBeInTheDocument();
    expect(await listStories(id)).toEqual([]);
  });
});

describe('StoryView', () => {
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
