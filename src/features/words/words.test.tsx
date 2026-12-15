import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../App';
import { ToastProvider } from '../../components/Toast';
import { AppStateProvider } from '../../state/AppState';
import { WordsPage } from './WordsPage';
import { addLearner, addWord, db, ensureDefaultLearner, listWords } from '../../data/db';
import type { WordInput } from '../../domain/types';

// Original test words with full niqqud.
const SEFER = 'סֵפֶר'; // book
const KATAV = 'כָּתַב'; // he wrote
const MELEKH = 'מֶלֶךְ'; // king
const EMPTY = 'No words yet. Add the words you learned today.';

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

async function renderApp(path = '/') {
  const user = userEvent.setup();
  render(<App router="memory" initialPath={path} />);
  await within(screen.getByRole('banner')).findByText(/^[^…]+$/, { selector: 'bdi' });
  return user;
}

/** Opens the "More details" section of the word form. */
async function openMore(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByText('More details'));
}

/** Pushes every review of the word a day into the future, so none is due. */
async function postponeReviews(wordId: string) {
  const later = new Date(Date.now() + 86_400_000).toISOString();
  await db.reviews.where('wordId').equals(wordId).modify({ dueAt: later });
}

/**
 * The form's buttons sit 140px lower while the root-list box is shown, plus the held space once it
 * is there. `spaceMoves: false` stands for a browser that scrolls by the space on its own.
 */
function stubButtonTop(spaceMoves = true) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    let top = 0;
    if (this.classList.contains('actions')) {
      const space = spaceMoves ? document.querySelector<HTMLElement>('.seed-space') : null;
      top = 400 + (document.querySelector('.seed-suggestion') ? 140 : 0) + (space ? parseFloat(space.style.blockSize) : 0);
    }
    return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) };
  });
}

/** jsdom has no `scrollIntoView`: this stands in for it until the test ends. */
function stubScrollIntoView() {
  const scrollIntoView = vi.fn();
  Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrollIntoView, configurable: true });
  onTestFinished(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
  return scrollIntoView;
}

/** The text of every Hebrew element inside the word list. */
function listedHebrew(): string[] {
  const list = document.querySelector('.word-list');
  if (!list) return [];
  return Array.from(list.querySelectorAll('.word-hebrew')).map((el) => el.textContent ?? '');
}

describe('WordsPage', () => {
  it('shows the empty state and an Add word link', async () => {
    await renderApp();
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add word' })).toHaveAttribute('href', '/words/new');
  });

  it('lists words with Hebrew, transliteration, English, count and a root link', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(KATAV, 'to write', { partOfSpeech: 'verb', root: 'כתב', transliteration: 'katav' }));
    await addWord(me.id, input(SEFER, 'book'));
    await renderApp();

    expect(await screen.findByText('2 words')).toBeInTheDocument();
    expect(listedHebrew().sort()).toEqual([KATAV, SEFER].sort());
    const hebrew = document.querySelector('.word-list [lang="he"]');
    expect(hebrew).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText('katav')).toBeInTheDocument();
    expect(screen.getByText('to write')).toBeInTheDocument();
    const rootLink = screen.getByRole('link', { name: /^Root(?!s)/ });
    expect(decodeURI(rootLink.getAttribute('href') ?? '')).toBe('/roots/כתב');
    expect(within(rootLink).getByText('כ־ת־ב')).toHaveAttribute('lang', 'he');
  });

  it('adds a word with niqqud and lists it with niqqud', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    await user.type(screen.getByLabelText('Tags', { selector: 'input' }), 'home, Duolingo ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('1 word')).toBeInTheDocument();
    expect(listedHebrew()).toEqual([SEFER]);
    const me = await ensureDefaultLearner();
    const [saved] = await listWords(me.id);
    expect(saved?.hebrew).toBe(SEFER);
    expect(saved?.tags).toEqual(['home', 'Duolingo']);
  });

  it('search without niqqud finds a word typed with niqqud', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(SEFER, 'book'));
    await addWord(me.id, input(MELEKH, 'king'));
    const user = await renderApp();
    await screen.findByText('2 words');

    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'ספר');
    await waitFor(() => expect(listedHebrew()).toEqual([SEFER]));
    expect(screen.getByText('1 of 2 words')).toBeInTheDocument();

    // Final-letter forms are ignored too: מלכ finds מֶלֶךְ.
    await user.clear(screen.getByRole('searchbox', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'מלכ');
    await waitFor(() => expect(listedHebrew()).toEqual([MELEKH]));

    await user.clear(screen.getByRole('searchbox', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'zebra');
    expect(await screen.findByText('No words match your search.')).toBeInTheDocument();
  });

  it('offers three ways to start when there are no words, and hides search and the due card', async () => {
    await renderApp();
    await screen.findByText(EMPTY);
    expect(screen.getByRole('link', { name: 'Add your first word' })).toHaveAttribute('href', '/words/new');
    expect(screen.getByRole('link', { name: 'Import a list' })).toHaveAttribute('href', '/words/import');
    expect(screen.getByRole('link', { name: 'Browse the root list' })).toHaveAttribute('href', '/roots');
    expect(screen.getByRole('link', { name: 'Open the guide' })).toHaveAttribute('href', '/guide');
    expect(screen.getByRole('link', { name: 'Import words' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add word' })).toHaveClass('primary');
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByText('Start review')).not.toBeInTheDocument();
    expect(screen.queryByText(/All caught up/)).not.toBeInTheDocument();
  });

  it('shows how many cards are due with a Start review link', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    await addWord(me.id, input(MELEKH, 'king'));
    await renderApp();

    // Two words with two directions each: four cards, all due now.
    expect(await screen.findByText('4 cards due')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start review' })).toHaveAttribute('href', '/review');
    expect(screen.queryByText(/All caught up/)).not.toBeInTheDocument();
    expect(await db.reviews.where('wordId').equals(word.id).count()).toBe(2);
  });

  it('says "1 card due" for exactly one', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    const [first] = await db.reviews.where('wordId').equals(word.id).toArray();
    await postponeReviews(word.id);
    await db.reviews.update(first?.id ?? '', { dueAt: new Date(Date.now() - 1000).toISOString() });
    await renderApp();
    expect(await screen.findByText('1 card due')).toBeInTheDocument();
  });

  it('says all caught up when words exist and nothing is due', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    await postponeReviews(word.id);
    await renderApp();
    expect(await screen.findByText('All caught up. Nothing is due right now.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Start review' })).not.toBeInTheDocument();
    expect(screen.queryByText(/cards? due/)).not.toBeInTheDocument();
  });

  it('counts the due cards again when the app comes back to the screen', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    await postponeReviews(word.id);
    await renderApp();
    expect(await screen.findByText('All caught up. Nothing is due right now.')).toBeInTheDocument();

    // Time passes while the app is in the background, then it is shown again without a reload.
    await db.reviews.where('wordId').equals(word.id).modify({ dueAt: new Date(Date.now() - 1000).toISOString() });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(await screen.findByText('2 cards due')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start review' })).toHaveAttribute('href', '/review');
    expect(screen.queryByText('All caught up. Nothing is due right now.')).not.toBeInTheDocument();
  });

  it('counts the due cards again after a minute while the page stays open, keeping search and focus', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    await postponeReviews(word.id);
    // Only the minute timer is fake; the database and the user events run for real.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    await renderApp();
    expect(await screen.findByText('All caught up. Nothing is due right now.')).toBeInTheDocument();
    const box = screen.getByRole('searchbox');
    await userEvent.setup().type(box, 'bo');
    box.focus();

    await db.reviews.where('wordId').equals(word.id).modify({ dueAt: new Date(Date.now() - 1000).toISOString() });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(await screen.findByText('2 cards due')).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toBe(box);
    expect(box).toHaveValue('bo');
    expect(box).toHaveFocus();
  });

  it('scrolls by the change in height when a recount moves the list while the page is scrolled', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    await postponeReviews(word.id);
    // The search field sits 80px lower when the due card is shown than under the one-line hint.
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top =
        this.classList.contains('field') && this.closest('.words-page')
          ? document.querySelector('.due-card')
            ? 200
            : 120
          : 0;
      return {
        top,
        bottom: top,
        left: 0,
        right: 0,
        width: 0,
        height: 0,
        x: 0,
        y: top,
        toJSON: () => ({}),
      };
    });
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
    Object.defineProperty(window, 'scrollY', {
      value: 300,
      configurable: true,
    });
    try {
      await renderApp();
      expect(await screen.findByText('All caught up. Nothing is due right now.')).toBeInTheDocument();
      scrollBy.mockClear();

      await db.reviews
        .where('wordId')
        .equals(word.id)
        .modify({ dueAt: new Date(Date.now() - 1000).toISOString() });
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(await screen.findByText('2 cards due')).toBeInTheDocument();
      expect(scrollBy).toHaveBeenCalledTimes(1);
      expect(scrollBy).toHaveBeenCalledWith({ top: 80, behavior: 'instant' });

      // Not scrolled: the page keeps its place and the due card is simply shown.
      Object.defineProperty(window, 'scrollY', {
        value: 0,
        configurable: true,
      });
      scrollBy.mockClear();
      await postponeReviews(word.id);
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(await screen.findByText('All caught up. Nothing is due right now.')).toBeInTheDocument();
      expect(scrollBy).not.toHaveBeenCalled();
    } finally {
      delete (window as { scrollY?: number }).scrollY;
      rect.mockRestore();
    }
  });

  it('counts the due cards of the active learner', async () => {
    const me = await ensureDefaultLearner();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    await addWord(me.id, input(SEFER, 'book'));
    const danasWord = await addWord(dana.id, input(MELEKH, 'king'));
    await postponeReviews(danasWord.id);
    const user = await renderApp();
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), dana.id);
    expect(await screen.findByText('All caught up. Nothing is due right now.')).toBeInTheDocument();
    expect(screen.queryByText('2 cards due')).not.toBeInTheDocument();
  });

  it('ignores ?q= in the address, drops it, and keeps what is typed, even when typing fast', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(SEFER, 'book'));
    await addWord(me.id, input(MELEKH, 'king'));
    const router = createMemoryRouter([{ path: '/', element: <WordsPage /> }], {
      initialEntries: ['/?q=%D7%A1%D7%A4%D7%A8&keep=1'],
    });
    const user = userEvent.setup({ delay: null });
    render(
      <AppStateProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AppStateProvider>,
    );
    const box = await screen.findByRole('searchbox', { name: 'Search' });
    expect(box).toHaveValue('');
    await waitFor(() => expect(router.state.location.search).toBe('?keep=1'));
    await waitFor(() => expect(listedHebrew()).toHaveLength(2));

    await user.type(box, 'a quick brown fox');
    await new Promise((r) => setTimeout(r, 50));
    expect(box).toHaveValue('a quick brown fox');
    expect(router.state.location.search).toBe('?keep=1');
  });

  it('keeps the text in the entry state, never in the address, and Back restores it', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(SEFER, 'book'));
    const router = createMemoryRouter(
      [
        { path: '/', element: <WordsPage /> },
        { path: '/words/:id', element: <p>a word page</p> },
      ],
      { initialEntries: ['/'] },
    );
    const user = userEvent.setup();
    render(
      <AppStateProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AppStateProvider>,
    );
    const box = await screen.findByRole('searchbox', { name: 'Search' });
    await user.type(box, 'zz');
    await waitFor(() => expect(router.state.location.state).toEqual({ wordsQuery: 'zz' }));
    expect(router.state.location.search).toBe('');
    expect(router.state.location.hash).toBe('');

    await act(() => router.navigate('/words/x'));
    expect(screen.getByText('a word page')).toBeInTheDocument();
    await act(() => router.navigate(-1));
    // One entry was replaced, not pushed: Back lands on the full text, not on "z".
    expect(router.state.location.state).toEqual({ wordsQuery: 'zz' });
    expect(await screen.findByRole('searchbox', { name: 'Search' })).toHaveValue('zz');
    expect(listedHebrew()).toEqual([]);

    await act(() => router.navigate('/'));
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveValue(''));
    await waitFor(() => expect(listedHebrew()).toEqual([SEFER]));
  });

  it('writes each change with replace and preventScrollReset, keeping other state of the entry', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(SEFER, 'book'));
    const router = createMemoryRouter([{ path: '/', element: <WordsPage /> }], {
      initialEntries: [{ pathname: '/', state: { other: 1 } }],
    });
    const spy = vi.spyOn(router, 'navigate');
    const user = userEvent.setup();
    render(
      <AppStateProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AppStateProvider>,
    );
    const box = await screen.findByRole('searchbox', { name: 'Search' });
    await user.type(box, 'q');
    await waitFor(() => expect(router.state.location.state).toEqual({ other: 1, wordsQuery: 'q' }));
    expect(spy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ replace: true, preventScrollReset: true }),
    );
    expect(router.state.location.search).toBe('');

    await user.clear(box);
    await waitFor(() => expect(router.state.location.state).toEqual({ other: 1 }));
  });

  it('does not mistake the late arrival of its own update for an outside change', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(SEFER, 'book'));
    const router = createMemoryRouter([{ path: '/', element: <WordsPage /> }], { initialEntries: ['/'] });
    // The data router applies navigations late, one after the other: the nth lands 40 ms * n later.
    const navigate = router.navigate.bind(router) as (...args: unknown[]) => Promise<void>;
    let asked = 0;
    router.navigate = ((...args: unknown[]) => {
      asked += 1;
      return new Promise<void>((resolve) => setTimeout(() => resolve(navigate(...args)), 40 * asked));
    }) as typeof router.navigate;
    const user = userEvent.setup({ delay: null });
    render(
      <AppStateProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AppStateProvider>,
    );
    const box = await screen.findByRole('searchbox', { name: 'Search' });
    await user.type(box, 'abcdef');
    expect(asked).toBe(6);
    // The first update ("a") arrives while the box already holds the whole word.
    await waitFor(() => expect(router.state.location.state).toEqual({ wordsQuery: 'a' }));
    expect(box).toHaveValue('abcdef');
    await waitFor(() => expect(router.state.location.state).toEqual({ wordsQuery: 'abcdef' }), {
      timeout: 2000,
    });
    expect(box).toHaveValue('abcdef');
    expect(router.state.location.search).toBe('');
  });

  it('offers Clear search when nothing matches, which empties and focuses the box', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(SEFER, 'book'));
    const user = await renderApp();
    const box = await screen.findByRole('searchbox', { name: 'Search' });
    await user.type(box, 'zebra');
    expect(await screen.findByText('No words match your search.')).toBeInTheDocument();
    expect(screen.getByText('0 of 1 word')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
    await waitFor(() => expect(listedHebrew()).toEqual([SEFER]));
    expect(screen.getByText('1 word')).toBeInTheDocument();
  });

  it('switching learner shows a separate empty list', async () => {
    const me = await ensureDefaultLearner();
    // A later createdAt keeps "Me" the default (first) learner.
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    await addWord(me.id, input(SEFER, 'book'));
    const user = await renderApp();
    await screen.findByText('1 word');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), dana.id);
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByText('Dana', { selector: 'bdi' })).toBeInTheDocument();
    expect(listedHebrew()).toEqual([]);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), me.id);
    expect(await screen.findByText('1 word')).toBeInTheDocument();
    expect(listedHebrew()).toEqual([SEFER]);
  });
});

const HINT = 'Saved as a noun. Open More details to change that or to set the gender; stories need it.';

function toastText(): string {
  return document.querySelector('.toast')?.textContent ?? '';
}

describe('WordForm', () => {
  it('marks Hebrew and English required in the label area and tucks the rest into More details', async () => {
    const user = await renderApp('/words/new');
    const hebrew = screen.getByLabelText('Hebrew', { selector: 'input' });
    expect(hebrew).toHaveAttribute('dir', 'rtl');
    expect(hebrew).toHaveAttribute('lang', 'he');
    expect(hebrew).toBeRequired();
    expect(screen.getByLabelText('English', { selector: 'input' })).toBeRequired();
    expect(hebrew.closest('.field')).toHaveTextContent('(required)');
    expect(screen.getByLabelText('English', { selector: 'input' }).closest('.field')).toHaveTextContent('(required)');

    const details = document.querySelector('details');
    expect(details).not.toHaveAttribute('open');
    expect(within(details as HTMLElement).getByText('More details')).toBeInTheDocument();
    for (const name of ['Transliteration', 'Root', 'Source', 'Tags', 'Notes']) {
      expect(details).toContainElement(screen.getByLabelText(name));
    }
    expect(details).toContainElement(screen.getByRole('combobox', { name: 'Part of speech' }));
    expect(details).not.toContainElement(hebrew);

    await openMore(user);
    expect(details).toHaveAttribute('open');
    expect(screen.getByLabelText('Root', { selector: 'input' })).toHaveAttribute('dir', 'rtl');
    expect(screen.getByLabelText('Source')).toHaveAttribute('placeholder', 'e.g. Duolingo unit 3…');
    expect(screen.getByRole('combobox', { name: 'Gender' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Binyan' })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Part of speech' }), 'verb');
    expect(screen.queryByRole('combobox', { name: 'Gender' })).not.toBeInTheDocument();
    const binyan = screen.getByRole('combobox', { name: 'Binyan' });
    expect(within(binyan).getByRole('option', { name: "Pa'al (פָּעַל)" })).toBeInTheDocument();
    expect(within(binyan).getAllByRole('option')).toHaveLength(8);
  });

  it('keeps a hint above More details that follows the part of speech and the gender', async () => {
    const user = await renderApp('/words/new');
    const hint = screen.getByText(HINT);
    expect(hint).toHaveClass('hint');
    expect(hint.nextElementSibling).toBe(document.querySelector('details'));

    await openMore(user);
    expect(screen.getByText(HINT)).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Part of speech' }), 'verb');
    expect(screen.getByText('Saved as a verb. Open More details to change that.')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Part of speech' }), 'adjective');
    expect(screen.getByText('Saved as an adjective. Open More details to change that.')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Part of speech' }), 'noun');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Gender' }), 'feminine');
    expect(screen.getByText('Saved as a noun. Open More details to change that.')).toBeInTheDocument();
  });

  it('adds a word with niqqud and lists it with niqqud', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    await openMore(user);
    await user.type(screen.getByLabelText('Tags', { selector: 'input' }), 'home, Duolingo ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('1 word')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Words' })).toBeInTheDocument();
    expect(toastText()).toContain(`Added ${SEFER}`);
    expect(listedHebrew()).toEqual([SEFER]);
    const me = await ensureDefaultLearner();
    const [saved] = await listWords(me.id);
    expect(saved?.hebrew).toBe(SEFER);
    expect(saved?.partOfSpeech).toBe('noun');
    expect(saved?.tags).toEqual(['home', 'Duolingo']);
  });

  it('suggests root details for the seed verb כָּתַב and fills them on "Use these details"', async () => {
    const user = await renderApp('/words/new');
    await openMore(user);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Part of speech' }), 'verb');
    await user.click(screen.getByText('More details'));
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), KATAV);

    const suggestion = await screen.findByText(/Found in the root list:/);
    expect(within(suggestion).getByText('כ־ת־ב')).toHaveAttribute('lang', 'he');
    expect(suggestion.textContent).toBe('Found in the root list: כ־ת־ב');

    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'write (my own gloss)');
    await user.click(screen.getByRole('button', { name: 'Use these details' }));

    // One line says what was filled in; the section stays closed.
    const filled = screen.getByText(/^Filled in:/);
    expect(filled.textContent).toBe('Filled in: Verb, root כ־ת־ב');
    expect(document.querySelector('details')).not.toHaveAttribute('open');

    await openMore(user);
    expect(screen.getByLabelText('Root', { selector: 'input' })).toHaveValue('כ־ת־ב');
    expect(screen.getByRole('combobox', { name: 'Binyan' })).toHaveValue('paal');
    expect(screen.getByRole('combobox', { name: 'Part of speech' })).toHaveValue('verb');
    expect(screen.getByLabelText('Transliteration', { selector: 'input' })).toHaveValue('katav');
    // English was not empty, so it is kept.
    expect(screen.getByLabelText('English', { selector: 'input' })).toHaveValue('write (my own gloss)');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('1 word');
    const me = await ensureDefaultLearner();
    const [saved] = await listWords(me.id);
    expect(saved).toMatchObject({
      hebrew: KATAV,
      root: 'כתב',
      binyan: 'paal',
      pattern: 'CaCaC',
      englishPresent3s: 'writes',
      english: 'write (my own gloss)',
    });
    expect(saved?.forms?.infinitive).toBe('לִכְתּוֹב');
  });

  it('fills English from the seed word when English is empty and gender for a seed noun', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), 'מכתב');
    await user.click(await screen.findByRole('button', { name: 'Use these details' }));
    expect(screen.getByLabelText('English', { selector: 'input' })).toHaveValue('letter (that you mail)');
    await openMore(user);
    expect(screen.getByRole('combobox', { name: 'Gender' })).toHaveValue('masculine');
    expect(screen.getByLabelText('Root', { selector: 'input' })).toHaveValue('כ־ת־ב');
  });

  it('shows no suggestion for a word that is not in the root list', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), 'זברה');
    expect(screen.queryByText(/Found in the root list/)).not.toBeInTheDocument();
  });

  it('shows "Root needs 3 or 4 Hebrew letters" for an invalid root and does not save', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    await openMore(user);
    const root = screen.getByLabelText('Root', { selector: 'input' });
    await user.type(root, 'סף');
    await user.tab();

    const error = await screen.findByText('Root needs 3 or 4 Hebrew letters');
    expect(root).toHaveAttribute('aria-invalid', 'true');
    expect(root).toHaveAttribute('aria-describedby', error.id);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Add word' })).toBeInTheDocument();
    const me = await ensureDefaultLearner();
    expect(await listWords(me.id)).toHaveLength(0);

    // A root typed with separators and a final letter parses.
    await user.clear(root);
    await user.type(root, 'ס.פ.ר');
    expect(screen.queryByText('Root needs 3 or 4 Hebrew letters')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('1 word');
    expect((await listWords(me.id))[0]?.root).toBe('ספר');
  });

  it('puts an error under each empty required field, focuses the first, and clears it on change', async () => {
    const user = await renderApp('/words/new');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const hebrew = screen.getByLabelText('Hebrew', { selector: 'input' });
    const english = screen.getByLabelText('English', { selector: 'input' });
    const hebrewError = await screen.findByText('Enter the Hebrew word.');
    const englishError = screen.getByText('Enter the English meaning.');
    expect(screen.queryByText('Hebrew and English are required.')).not.toBeInTheDocument();
    expect(hebrew).toHaveAttribute('aria-invalid', 'true');
    expect(hebrew).toHaveAttribute('aria-describedby', hebrewError.id);
    expect(english).toHaveAttribute('aria-invalid', 'true');
    expect(english).toHaveAttribute('aria-describedby', englishError.id);
    expect(hebrew.closest('.field')).toContainElement(hebrewError);
    expect(hebrew).toHaveFocus();
    const me = await ensureDefaultLearner();
    expect(await listWords(me.id)).toHaveLength(0);

    await user.type(hebrew, 'ב');
    expect(screen.queryByText('Enter the Hebrew word.')).not.toBeInTheDocument();
    expect(hebrew).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByText('Enter the English meaning.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(english).toHaveFocus();
  });

  it('opens More details and focuses Root when the root is the problem', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    await openMore(user);
    await user.type(screen.getByLabelText('Root', { selector: 'input' }), 'סף');
    await openMore(user);
    const details = document.querySelector('details');
    expect(details).not.toHaveAttribute('open');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(details).toHaveAttribute('open');
    expect(screen.getByLabelText('Root', { selector: 'input' })).toHaveFocus();
    expect(screen.getByText('Root needs 3 or 4 Hebrew letters')).toBeInTheDocument();
  });

  it('"Save and add another" stores the word, keeps Source and Tags, and focuses Hebrew', async () => {
    const user = await renderApp('/words/new');
    await openMore(user);
    await user.type(screen.getByLabelText('Source'), 'Duolingo unit 3');
    await user.type(screen.getByLabelText('Tags'), 'home');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    await user.click(screen.getByRole('button', { name: 'Save and add another' }));

    await waitFor(() => expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveValue(''));
    expect(toastText()).toContain(`Added ${SEFER}`);
    expect(screen.getByRole('heading', { level: 1, name: 'Add word' })).toBeInTheDocument();
    expect(screen.getByLabelText('English', { selector: 'input' })).toHaveValue('');
    expect(screen.getByLabelText('Source')).toHaveValue('Duolingo unit 3');
    expect(screen.getByLabelText('Tags')).toHaveValue('home');
    expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save and add another' })).toBeEnabled();

    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), MELEKH);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'king');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('2 words');
    const me = await ensureDefaultLearner();
    const saved = await listWords(me.id);
    expect(saved).toHaveLength(2);
    expect(saved.every((w) => w.source === 'Duolingo unit 3' && w.tags.join() === 'home')).toBe(true);
  });

  it('only the pressed button reads "Saving…" and both are disabled until the save ends', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save and add another' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Save and add another' }));
    const saving = screen.getByRole('button', { name: 'Saving…' });
    expect(saving).toBeDisabled();
    expect(screen.getAllByRole('button', { name: 'Saving…' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save and add another' })).toBeEnabled());
  });

  it('saves once when Save is double-clicked', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    const save = screen.getByRole('button', { name: 'Save' });
    await user.dblClick(save);
    await screen.findByText('1 word');
    const me = await ensureDefaultLearner();
    expect(await listWords(me.id)).toHaveLength(1);
    expect(await db.reviews.where('learnerId').equals(me.id).count()).toBe(2);
  });

  it('saves once when the form is submitted again (Enter) while a save is running', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    const form = screen.getByRole('button', { name: 'Save' }).closest('form') as HTMLFormElement;
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    fireEvent.submit(form);
    fireEvent.submit(form);
    await screen.findByText('1 word');
    const me = await ensureDefaultLearner();
    expect(await listWords(me.id)).toHaveLength(1);
  });

  it('a second tap on "Save and add another" right after the first shows no errors', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    const another = screen.getByRole('button', { name: 'Save and add another' });
    await user.click(another);
    await waitFor(() => expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveValue(''));
    expect(another).toBeEnabled();

    await user.click(another);
    expect(screen.queryByText('Enter the Hebrew word.')).not.toBeInTheDocument();
    expect(screen.queryByText('Enter the English meaning.')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveFocus();
    const me = await ensureDefaultLearner();
    expect(await listWords(me.id)).toHaveLength(1);
  });

  it('keeps the buttons where they were after "Save and add another" on a root-list word, until typing', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), KATAV);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'write');
    expect(await screen.findByText(/Found in the root list:/)).toBeInTheDocument();
    stubButtonTop();
    await user.click(screen.getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveValue(''));

    const space = document.querySelector<HTMLElement>('.seed-space');
    expect(space).not.toBeNull();
    expect(space?.style.blockSize).toBe('140px');
    expect(space).toHaveAttribute('aria-hidden', 'true');
    expect(space?.textContent).toBe('');
    expect(space?.querySelector('button')).toBeNull();
    expect(screen.queryByText(/Found in the root list/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use these details' })).not.toBeInTheDocument();
    expect(document.querySelector('.actions')?.getBoundingClientRect().top).toBe(540);

    // A second tap at the same spot lands on the button: no error, Hebrew keeps focus, no scrolling.
    const focus = vi.spyOn(screen.getByLabelText('Hebrew', { selector: 'input' }), 'focus');
    await user.click(screen.getByRole('button', { name: 'Save and add another' }));
    expect(screen.queryByText('Enter the Hebrew word.')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveFocus();
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    expect(document.querySelector('.seed-space')).not.toBeNull();

    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), 'א');
    expect(document.querySelector('.seed-space')).toBeNull();
  });

  it('scrolls the buttons back when the browser takes the kept space out of the scroll position', async () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), KATAV);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'write');
    stubButtonTop(false);
    await user.click(screen.getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(document.querySelector('.seed-space')).not.toBeNull());
    expect(scrollBy.mock.calls).toEqual([[{ top: -140, behavior: 'instant' }]]);
  });

  it.each([
    { open: true, shown: 1 },
    { open: false, shown: 0 },
  ])('after "Save and add another" brings an off-screen Hebrew box back: More details open $open', async ({ open, shown }) => {
    const scrollIntoView = stubScrollIntoView();
    const user = await renderApp('/words/new');
    const hebrew = screen.getByLabelText('Hebrew', { selector: 'input' });
    await user.type(hebrew, KATAV);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'write');
    if (open) await openMore(user);
    vi.spyOn(hebrew, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -375, 300, 48));
    const another = screen.getByRole('button', { name: 'Save and add another' });
    await user.click(another);
    await waitFor(() => expect(hebrew).toHaveValue(''));
    expect(scrollIntoView).toHaveBeenCalledTimes(shown);
    // The second tap of a double tap does the same.
    await user.click(another);
    expect(screen.queryByText('Enter the Hebrew word.')).not.toBeInTheDocument();
    expect(scrollIntoView).toHaveBeenCalledTimes(shown * 2);
    expect(scrollIntoView.mock.contexts.every((el) => el === hebrew)).toBe(true);
    // With the buttons kept, the box comes back at the next typing, once.
    await user.type(hebrew, 'אב');
    expect(scrollIntoView).toHaveBeenCalledTimes(open ? 2 : 1);
    expect(scrollIntoView.mock.contexts.every((el) => el === hebrew)).toBe(true);
  });

  // The box is 48px high, the window 768px; 96px at the top are for the toast, 72px at the bottom for the bar.
  it.each([
    { top: 95, shown: 1 },
    { top: 96, shown: 0 },
    { top: 648, shown: 0 },
    { top: 649, shown: 1 },
  ])('treats a Hebrew box under the toast or the bottom bar as out of view: top $top', async ({ top, shown }) => {
    const scrollIntoView = stubScrollIntoView();
    expect(window.innerHeight).toBe(768);
    const page = document.documentElement;
    page.style.setProperty('scroll-padding-bottom', '72px');
    onTestFinished(() => page.removeAttribute('style'));
    const user = await renderApp('/words/new');
    const hebrew = screen.getByLabelText('Hebrew', { selector: 'input' });
    hebrew.style.setProperty('scroll-margin-top', '96px');
    await user.type(hebrew, SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    await openMore(user);
    vi.spyOn(hebrew, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 300, 48));
    await user.click(screen.getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(hebrew).toHaveValue(''));
    expect(scrollIntoView).toHaveBeenCalledTimes(shown);
  });

  it('does not scroll to Hebrew after "Save and add another" on a word that is not in the root list', async () => {
    const scrollIntoView = stubScrollIntoView();
    const user = await renderApp('/words/new');
    const hebrew = screen.getByLabelText('Hebrew', { selector: 'input' });
    await user.type(hebrew, 'זברה');
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'zebra');
    expect(screen.queryByText(/Found in the root list/)).not.toBeInTheDocument();
    vi.spyOn(hebrew, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -44, 300, 48));
    const focus = vi.spyOn(hebrew, 'focus');
    await user.click(screen.getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(hebrew).toHaveValue(''));
    expect(hebrew).toHaveFocus();
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('keeps no space after "Save and add another" with More details open', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), KATAV);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'write');
    await openMore(user);
    stubButtonTop();
    await user.click(screen.getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveValue(''));
    expect(document.querySelector('.seed-space')).toBeNull();
  });

  it('drops the "Filled in" line when the root or the part of speech is edited afterwards', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), KATAV);
    await user.click(await screen.findByRole('button', { name: 'Use these details' }));
    expect(screen.getByText(/^Filled in:/)).toBeInTheDocument();
    await openMore(user);
    await user.type(screen.getByLabelText('Root', { selector: 'input' }), 'ד');
    expect(screen.queryByText(/^Filled in:/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Use these details' }));
    expect(screen.getByText(/^Filled in:/)).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Part of speech' }), 'noun');
    expect(screen.queryByText(/^Filled in:/)).not.toBeInTheDocument();
  });

  it('shows a failed save near the buttons, keeps the input and re-enables the buttons', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    vi.spyOn(db.words, 'add').mockRejectedValue(new Error('The disk is full.'));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toBe('');
    expect(alert.closest('form')).not.toBeNull();
    expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveValue(SEFER);
    expect(screen.getByLabelText('English', { selector: 'input' })).toHaveValue('book');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save and add another' })).toBeEnabled();
    expect(screen.getByRole('heading', { level: 1, name: 'Add word' })).toBeInTheDocument();
  });

  describe('unsaved changes', () => {
    it('asks before leaving a form with typing in it, and Stay keeps it', async () => {
      const user = await renderApp('/words/new');
      await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
      await user.click(screen.getByRole('link', { name: 'Roots' }));

      const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
      await user.click(within(dialog).getByRole('button', { name: 'Stay' }));
      expect(screen.getByRole('heading', { level: 1, name: 'Add word' })).toBeInTheDocument();
      expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveValue(SEFER);
    });

    it('does not ask when nothing was typed', async () => {
      const user = await renderApp('/words/new');
      await user.click(screen.getByRole('link', { name: 'Roots' }));
      expect(await screen.findByRole('heading', { level: 1, name: 'Roots' })).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('does not ask after Save, which leaves for Words', async () => {
      const user = await renderApp('/words/new');
      await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
      await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('1 word')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('after "Save and add another" asks nothing until a second word is typed', async () => {
      const user = await renderApp('/words/new');
      await openMore(user);
      await user.type(screen.getByLabelText('Tags'), 'home');
      await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
      await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
      await user.click(screen.getByRole('button', { name: 'Save and add another' }));
      await waitFor(() => expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveValue(''));

      // The kept Tags are not "unsaved": leaving now asks nothing.
      expect(screen.getByLabelText('Tags')).toHaveValue('home');
      await user.click(screen.getByRole('link', { name: 'Roots' }));
      expect(await screen.findByRole('heading', { level: 1, name: 'Roots' })).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('after "Save and add another" a second typed word is guarded again', async () => {
      const user = await renderApp('/words/new');
      await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
      await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
      await user.click(screen.getByRole('button', { name: 'Save and add another' }));
      await waitFor(() => expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveValue(''));

      await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), MELEKH);
      await user.click(screen.getByRole('link', { name: 'Roots' }));
      expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'Add word' })).toBeInTheDocument();
    });
  });
});

describe('WordDetailPage', () => {
  it('shows the word, its root link and a Pealim link that opens in a new tab', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(KATAV, 'to write', { partOfSpeech: 'verb', root: 'כתב', binyan: 'paal' }));
    await renderApp(`/words/${word.id}`);

    const title = await screen.findByRole('heading', { level: 1 });
    expect(title).toHaveTextContent(KATAV);
    expect(title).toHaveAttribute('lang', 'he');
    expect(title).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText('to write')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to words' })).toHaveAttribute('href', '/');
    expect(document.querySelector('.card .details')).not.toBeNull();
    expect(decodeURI(screen.getByRole('link', { name: 'כ־ת־ב' }).getAttribute('href') ?? '')).toBe('/roots/כתב');
    const pealim = screen.getByRole('link', { name: 'Look up on Pealim' });
    expect(pealim).toHaveAttribute('href', 'https://www.pealim.com/search/?q=%D7%9B%D7%AA%D7%91');
    expect(pealim).toHaveAttribute('target', '_blank');
    expect(pealim).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('has no Pealim link when the word has no root', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    await renderApp(`/words/${word.id}`);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('link', { name: 'Look up on Pealim' })).not.toBeInTheDocument();
  });

  it('edits a word: focus goes to the form, Save returns to that word with a toast and focuses Edit', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book', { root: 'ספר' }));
    const user = await renderApp(`/words/${word.id}`);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));

    const heading = screen.getByRole('heading', { level: 1, name: 'Edit word' });
    expect(heading).toHaveFocus();
    // A word with a root has its details section open.
    expect(document.querySelector('details')).toHaveAttribute('open');
    expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveValue(SEFER);
    expect(screen.getByLabelText('Root', { selector: 'input' })).toHaveValue('ס־פ־ר');
    expect(screen.queryByText(/^Saved as/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save and add another' })).not.toBeInTheDocument();
    const english = screen.getByLabelText('English', { selector: 'input' });
    await user.clear(english);
    await user.type(english, 'a book');
    await user.clear(screen.getByLabelText('Root', { selector: 'input' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('a book')).toBeInTheDocument();
    expect(toastText()).toContain('Saved changes');
    // Back on that word's page, not the list.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(SEFER);
    expect(screen.getByRole('link', { name: 'Back to words' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus();
    const saved = (await listWords(me.id))[0];
    expect(saved).toMatchObject({ id: word.id, english: 'a book', hebrew: SEFER });
    expect(saved?.root).toBeUndefined();
  });

  it('opens More details only when the word has something beyond its part of speech', async () => {
    const me = await ensureDefaultLearner();
    const plain = await addWord(me.id, input(SEFER, 'book'));
    const user = await renderApp(`/words/${plain.id}`);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(document.querySelector('details')).not.toHaveAttribute('open');
  });

  it('Cancel returns to the word without saving and focuses Edit', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    const user = await renderApp(`/words/${word.id}`);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await user.type(screen.getByLabelText('English', { selector: 'input' }), ' changed');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(await screen.findByRole('button', { name: 'Edit' })).toHaveFocus();
    expect(screen.getByText('book')).toBeInTheDocument();
    expect((await db.words.get(word.id))?.english).toBe('book');
    expect(screen.queryByText('Saved changes')).not.toBeInTheDocument();
  });

  it('deletes a word only after the in-app confirmation', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    const confirm = vi.spyOn(window, 'confirm');
    const user = await renderApp(`/words/${word.id}`);
    expect(await db.reviews.where('wordId').equals(word.id).count()).toBe(2);

    // Keep word: nothing changes.
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    let dialog = await screen.findByRole('dialog', { name: 'Delete this word?' });
    expect(dialog).toHaveTextContent(SEFER);
    expect(dialog).toHaveTextContent('book');
    expect(dialog).toHaveTextContent('review history');
    await user.click(within(dialog).getByRole('button', { name: 'Keep word' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await db.words.get(word.id)).toBeDefined();
    expect(await db.reviews.where('wordId').equals(word.id).count()).toBe(2);
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();

    // Escape: nothing changes either.
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await screen.findByRole('dialog', { name: 'Delete this word?' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await db.words.get(word.id)).toBeDefined();
    expect(await db.reviews.where('wordId').equals(word.id).count()).toBe(2);

    // Delete word: the word and both review rows go, a toast says so, and Words opens.
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    dialog = await screen.findByRole('dialog', { name: 'Delete this word?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete word' }));
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(toastText()).toContain(`Deleted ${SEFER}`);
    expect(await db.words.get(word.id)).toBeUndefined();
    expect(await db.reviews.where('wordId').equals(word.id).count()).toBe(0);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('shows "Word not found" for an unknown id', async () => {
    await renderApp('/words/missing');
    expect(await screen.findByRole('heading', { level: 1, name: 'Word not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to words' })).toBeInTheDocument();
  });
});
