import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import type { ApiClient } from '../../data/apiClient';
import { addLearner, addWord, countDueReviews, db, ensureDefaultLearner, saveReview } from '../../data/db';
import type { AccountInfo, SyncChange } from '../../domain/api';
import { saveLink, saveSignedIn } from '../../state/account';
import { isBusy, whenIdle } from '../../state/busy';
import { AppStateProvider, useAppState } from '../../state/AppState';
import { ReviewPage } from './ReviewPage';
import type { ReviewDirection, ReviewState, WordInput } from '../../domain/types';
import { learnerPill, openAccountMenu } from '../../../tests/helpers/accountMenu';

vi.mock('../../data/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/db')>();
  return { ...actual, countDueReviews: vi.fn(actual.countDueReviews) };
});

vi.mock('../../state/busy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/busy')>();
  return { ...actual, whenIdle: vi.fn(actual.whenIdle) };
});

// Original test words with full niqqud.
const KATAV = 'כָּתַב'; // he wrote
const SEFER = 'סֵפֶר'; // book
const DAY_MS = 24 * 60 * 60 * 1000;
const EMPTY = 'Nothing to review right now.';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

function input(hebrew: string, english: string, overrides: Partial<WordInput> = {}): WordInput {
  return { hebrew, english, partOfSpeech: 'noun', tags: [], ...overrides };
}

async function review(wordId: string, direction: ReviewDirection): Promise<ReviewState> {
  const state = await db.reviews.get(`${wordId}:${direction}`);
  if (!state) throw new Error(`missing review ${wordId}:${direction}`);
  return state;
}

/** Moves a review's due time to `dueAt` (an ISO string). */
async function setDue(wordId: string, direction: ReviewDirection, dueAt: string): Promise<void> {
  await saveReview({ ...(await review(wordId, direction)), dueAt });
}

/** One word (כָּתַב, root כתב) whose he-en card is due first and en-he card second. */
async function oneWordTwoCards() {
  const me = await ensureDefaultLearner();
  const word = await addWord(
    me.id,
    input(KATAV, 'to write', { partOfSpeech: 'verb', root: 'כתב', transliteration: 'katav' }),
  );
  const base = Date.now() - 60_000;
  await setDue(word.id, 'he-en', new Date(base - 60_000).toISOString());
  await setDue(word.id, 'en-he', new Date(base).toISOString());
  return word;
}

async function renderReview() {
  const user = userEvent.setup();
  render(<App router="memory" initialPath="/review" />);
  await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
  return user;
}

function prompt(): HTMLElement {
  return screen.getByTestId('review-prompt');
}

describe('ReviewPage', () => {
  it('shows the empty state with the word count when nothing is due', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    const later = new Date(Date.now() + DAY_MS).toISOString();
    await setDue(word.id, 'he-en', later);
    await setDue(word.id, 'en-he', later);
    await renderReview();

    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(screen.getByText('You have 1 word.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show answer' })).not.toBeInTheDocument();
  });

  it('shows the due cards one at a time: Hebrew prompt, Show answer, then the answer side', async () => {
    await oneWordTwoCards();
    const user = await renderReview();

    expect(await screen.findByText('1 of 2')).toBeInTheDocument();
    const he = within(prompt()).getByText(KATAV);
    expect(he).toHaveAttribute('lang', 'he');
    expect(he).toHaveAttribute('dir', 'rtl');
    expect(screen.queryByText('to write')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Good' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    const answer = screen.getByTestId('review-answer');
    expect(within(answer).getByText(KATAV)).toHaveAttribute('lang', 'he');
    expect(within(answer).getByText('to write')).toBeInTheDocument();
    expect(within(answer).getByText('katav')).toBeInTheDocument();
    const rootLink = within(answer).getByRole('link');
    expect(decodeURI(rootLink.getAttribute('href') ?? '')).toBe('/roots/כתב');
    expect(within(rootLink).getByText('כ־ת־ב')).toHaveAttribute('lang', 'he');
    const grades = within(screen.getByRole('group', { name: 'Grade' })).getAllByRole('button');
    expect(grades).toHaveLength(4);
    for (const [i, name] of ['Again', 'Hard', 'Good', 'Easy'].entries()) {
      expect(screen.getAllByRole('button', { name })[0]).toBe(grades[i]);
    }
    // The real grade() result: a new card is due in 10 min / 1 day / 1 day / 4 days.
    expect(screen.getByRole('button', { name: 'Again' })).toHaveAccessibleDescription('10 min');
    expect(screen.getByRole('button', { name: 'Hard' })).toHaveAccessibleDescription('1 day');
    expect(screen.getByRole('button', { name: 'Good' })).toHaveAccessibleDescription('1 day');
    expect(screen.getByRole('button', { name: 'Easy' })).toHaveAccessibleDescription('4 days');
  });

  it('grading Good saves the graded state (dueAt one day on) and advances to the English prompt', async () => {
    const word = await oneWordTwoCards();
    const user = await renderReview();
    await screen.findByText('1 of 2');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));

    const before = Date.now();
    await user.click(screen.getByRole('button', { name: 'Good' }));
    expect(await screen.findByText('2 of 2')).toBeInTheDocument();
    const after = Date.now();

    const graded = await review(word.id, 'he-en');
    expect(graded.repetitions).toBe(1);
    expect(graded.intervalDays).toBe(1);
    const due = Date.parse(graded.dueAt);
    expect(due).toBeGreaterThanOrEqual(before + DAY_MS);
    expect(due).toBeLessThanOrEqual(after + DAY_MS);
    // The other direction is untouched.
    expect((await review(word.id, 'en-he')).repetitions).toBe(0);

    // en-he: English prompt, no Hebrew until the answer is shown.
    expect(within(prompt()).getByText('to write')).toBeInTheDocument();
    expect(prompt().querySelector('[lang="he"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show answer' })).toBeInTheDocument();
  });

  it('shows the summary after the last card is graded', async () => {
    const word = await oneWordTwoCards();
    const user = await renderReview();
    await screen.findByText('1 of 2');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Easy' }));
    await screen.findByText('2 of 2');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Hard' }));

    expect(await screen.findByRole('heading', { name: 'Session done' })).toHaveFocus();
    expect(screen.getByText('You reviewed 2 cards.')).toBeInTheDocument();
    expect(screen.getByText('Easy: 1')).toBeInTheDocument();
    expect(screen.getByText('Hard: 1')).toBeInTheDocument();
    expect(screen.queryByText('Good: 0')).not.toBeInTheDocument();
    expect(screen.getByText('All caught up. Nothing is due right now.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to your words' })).toHaveAttribute('href', '/');
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
    expect((await review(word.id, 'he-en')).intervalDays).toBe(4); // easy on a new card
    expect((await review(word.id, 'en-he')).intervalDays).toBe(1); // hard on a new card
  });

  it('keyboard: Space shows the answer and keys 1–4 grade (only once the answer is shown)', async () => {
    const word = await oneWordTwoCards();
    const user = await renderReview();
    await screen.findByText('1 of 2');

    // A grade key before the answer is shown does nothing.
    await user.keyboard('3');
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect((await review(word.id, 'he-en')).repetitions).toBe(0);

    await user.keyboard(' ');
    expect(within(screen.getByTestId('review-answer')).getByText('to write')).toBeInTheDocument();

    await user.keyboard('3');
    expect(await screen.findByText('2 of 2')).toBeInTheDocument();
    await waitFor(async () => expect((await review(word.id, 'he-en')).repetitions).toBe(1));

    await user.keyboard(' ');
    await user.keyboard('1');
    expect(await screen.findByRole('heading', { name: 'Session done' })).toBeInTheDocument();
    const again = await review(word.id, 'en-he');
    expect(again.lapses).toBe(1);
    expect(again.repetitions).toBe(0);
  });

  it('shows a progress bar labelled Review progress', async () => {
    await oneWordTwoCards();
    const user = await renderReview();
    await screen.findByText('1 of 2');
    const bar = screen.getByRole('progressbar', { name: 'Review progress' });
    expect(bar).toHaveAttribute('aria-valuemax', '2');
    expect(bar).toHaveAttribute('aria-valuenow', '0');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await screen.findByText('2 of 2');
    expect(screen.getByRole('progressbar', { name: 'Review progress' })).toHaveAttribute('aria-valuenow', '1');
  });

  it('shows next-review times computed from grade() for a card that has history', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    const state = await review(word.id, 'he-en');
    // repetitions 2, interval 6 days, ease 2.5: good = 15 days, hard = 7 days, easy = round(15 * 1.3) = 20 days.
    await saveReview({
      ...state,
      repetitions: 2,
      intervalDays: 6,
      ease: 2.5,
      dueAt: new Date(Date.now() - 60_000).toISOString(),
    });
    await setDue(word.id, 'en-he', new Date(Date.now() + DAY_MS).toISOString());
    const user = await renderReview();
    await user.click(await screen.findByRole('button', { name: 'Show answer' }));
    expect(screen.getByRole('button', { name: 'Again' })).toHaveAccessibleDescription('10 min');
    expect(screen.getByRole('button', { name: 'Hard' })).toHaveAccessibleDescription('7 days');
    expect(screen.getByRole('button', { name: 'Good' })).toHaveAccessibleDescription('15 days');
    expect(screen.getByRole('button', { name: 'Easy' })).toHaveAccessibleDescription('20 days');
  });

  it('moves focus: not on load; answer when revealed; Show answer on the next card', async () => {
    await oneWordTwoCards();
    const user = await renderReview();
    const show = await screen.findByRole('button', { name: 'Show answer' });
    expect(show).not.toHaveFocus();
    await user.click(show);
    expect(screen.getByTestId('review-answer')).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await screen.findByText('2 of 2');
    expect(screen.getByRole('button', { name: 'Show answer' })).toHaveFocus();
  });

  it('keeps the card and offers another try when a save fails', async () => {
    const word = await oneWordTwoCards();
    const user = await renderReview();
    await screen.findByText('1 of 2');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    const spy = vi.spyOn(db.reviews, 'put').mockRejectedValueOnce(new Error('disk full'));
    await user.click(screen.getByRole('button', { name: 'Good' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save this answer. Try again.');
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect((await review(word.id, 'he-en')).repetitions).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Good' }));
    expect(await screen.findByText('2 of 2')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect((await review(word.id, 'he-en')).repetitions).toBe(1);
    spy.mockRestore();
  });

  it('with no words, the empty state offers Add word', async () => {
    await ensureDefaultLearner();
    await renderReview();
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(screen.getByText('You have 0 words.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to your words' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add word' })).toHaveAttribute('href', '/words/new');
  });

  it('a session of more than 20 due cards: Review more continues with the rest', async () => {
    const me = await ensureDefaultLearner();
    for (let i = 0; i < 11; i++) await addWord(me.id, input(`${SEFER}${i}`, `book ${i}`));
    const user = await renderReview();
    await screen.findByText('1 of 20');
    for (let i = 0; i < 20; i++) {
      await user.keyboard(' ');
      await user.keyboard('3');
      if (i < 19) await screen.findByText(`${i + 2} of 20`);
    }
    expect(await screen.findByRole('heading', { name: 'Session done' })).toHaveFocus();
    expect(screen.getByText('You reviewed 20 cards.')).toBeInTheDocument();
    expect(screen.getByText('Good: 20')).toBeInTheDocument();
    expect(screen.getByText('2 more cards due')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Review more' }));
    expect(await screen.findByText('1 of 2')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Show answer' })).toHaveFocus();
    await user.keyboard(' ');
    await user.keyboard('3');
    await screen.findByText('2 of 2');
    await user.keyboard(' ');
    await user.keyboard('3');
    expect(await screen.findByRole('heading', { name: 'Session done' })).toBeInTheDocument();
    expect(screen.getByText('You reviewed 2 cards.')).toBeInTheDocument();
    expect(screen.getByText('All caught up. Nothing is due right now.')).toBeInTheDocument();
  }, 30_000);

  it('says "1 more card due" for a single remaining card', async () => {
    const me = await ensureDefaultLearner();
    for (let i = 0; i < 10; i++) await addWord(me.id, input(`${SEFER}${i}`, `book ${i}`));
    const extra = await addWord(me.id, input(KATAV, 'to write'));
    await setDue(extra.id, 'en-he', new Date(Date.now() + DAY_MS).toISOString());
    const user = await renderReview();
    await screen.findByText('1 of 20');
    for (let i = 0; i < 20; i++) {
      await user.keyboard(' ');
      await user.keyboard('3');
      if (i < 19) await screen.findByText(`${i + 2} of 20`);
    }
    expect(await screen.findByText('1 more card due')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review more' })).toBeInTheDocument();
  }, 30_000);

  it('switching learner starts a fresh session', async () => {
    await oneWordTwoCards();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    const user = await renderReview();
    await screen.findByText('1 of 2');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Easy' }));
    await screen.findByText('2 of 2');

    await user.selectOptions(await openAccountMenu(user), dana.id);
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Session done' })).not.toBeInTheDocument();
  });

  it('a finished session does not leak into the next learner: fresh cards, fresh summary', async () => {
    await oneWordTwoCards();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    await addWord(dana.id, input(SEFER, 'book'));
    const user = await renderReview();
    for (const n of [1, 2]) {
      await screen.findByText(`${n} of 2`);
      await user.click(screen.getByRole('button', { name: 'Show answer' }));
      await user.click(screen.getByRole('button', { name: 'Good' }));
    }
    expect(await screen.findByRole('heading', { name: 'Session done' })).toBeInTheDocument();

    await user.selectOptions(await openAccountMenu(user), dana.id);
    expect(await screen.findByText('1 of 2')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Session done' })).not.toBeInTheDocument();
    for (const n of [1, 2]) {
      await screen.findByText(`${n} of 2`);
      await user.click(screen.getByRole('button', { name: 'Show answer' }));
      await user.click(screen.getByRole('button', { name: 'Easy' }));
    }
    expect(await screen.findByRole('heading', { name: 'Session done' })).toBeInTheDocument();
    expect(screen.getByText('Easy: 2')).toBeInTheDocument();
    expect(screen.queryByText('Good: 2')).not.toBeInTheDocument();
  });

  it('editing data elsewhere (version bump, same learner) restarts the session', async () => {
    await oneWordTwoCards();
    const user = userEvent.setup();
    function Refresh() {
      const { refresh } = useAppState();
      return (
        <button type="button" onClick={refresh}>
          Refresh data
        </button>
      );
    }
    render(
      <AppStateProvider>
        <MemoryRouter>
          <Refresh />
          <ReviewPage />
        </MemoryRouter>
      </AppStateProvider>,
    );
    await screen.findByText('1 of 2');
    await user.keyboard(' ');
    await user.keyboard('3');
    await screen.findByText('2 of 2');

    await user.click(screen.getByRole('button', { name: 'Refresh data' }));
    // Restarted from the data: the graded card is no longer due, so one card remains.
    expect(await screen.findByText('1 of 1')).toBeInTheDocument();
  });

  it('when the due count cannot be read, the summary does not claim all caught up', async () => {
    await oneWordTwoCards();
    const user = await renderReview();
    await screen.findByText('1 of 2');
    await user.keyboard(' ');
    await user.keyboard('3');
    await screen.findByText('2 of 2');
    vi.mocked(countDueReviews).mockRejectedValueOnce(new Error('read failed'));
    await user.keyboard(' ');
    await user.keyboard('3');
    expect(await screen.findByRole('heading', { name: 'Session done' })).toBeInTheDocument();
    expect(screen.queryByText(/All caught up/)).not.toBeInTheDocument();
    expect(screen.queryByText(/more cards? due/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review more' })).toBeInTheDocument();
  });

  it('a save still running when the learner changes does not touch the new session', async () => {
    await oneWordTwoCards();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    await addWord(dana.id, input(SEFER, 'book'));
    const user = await renderReview();
    await screen.findByText('1 of 2');
    await user.keyboard(' ');

    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // The save now runs in one rw transaction over `reviews`; a transaction held open would also
    // hold back the new learner's reads, so the save is held just before its transaction starts.
    const original = db.transaction.bind(db) as (...args: unknown[]) => Promise<unknown>;
    const spy = vi.spyOn(db, 'transaction').mockImplementationOnce((async (...args: unknown[]) => {
      await gate;
      return original(...args);
    }) as unknown as typeof db.transaction);
    await user.keyboard('3');
    await user.selectOptions(await openAccountMenu(user), dana.id);
    expect(await screen.findByText('1 of 2')).toBeInTheDocument();

    release();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect(screen.queryByText('2 of 2')).not.toBeInTheDocument();
    spy.mockRestore();
  });

  it('a save that fails after the learner changed shows no alert in the new session', async () => {
    await oneWordTwoCards();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    await addWord(dana.id, input(SEFER, 'book'));
    const user = await renderReview();
    await screen.findByText('1 of 2');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));

    let fail: () => void = () => undefined;
    const gate = new Promise<void>((_, reject) => {
      fail = () => reject(new Error('disk full'));
    });
    // The save now runs in one rw transaction over `reviews`; a transaction held open would also
    // hold back the new learner's reads, so the save is held just before its transaction starts.
    const original = db.transaction.bind(db) as (...args: unknown[]) => Promise<unknown>;
    const spy = vi.spyOn(db, 'transaction').mockImplementationOnce((async (...args: unknown[]) => {
      await gate;
      return original(...args);
    }) as unknown as typeof db.transaction);
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await user.selectOptions(await openAccountMenu(user), dana.id);
    expect(await screen.findByText('1 of 2')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Show answer' }));
    expect(await screen.findByRole('button', { name: 'Easy' })).toBeInTheDocument();

    fail();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    spy.mockRestore();
  });

  describe('recount (the app came back, a minute passed, or Review was pressed again)', () => {
    /** The page becomes visible again: useRecount counts once more. */
    function comeBack() {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }

    /** Grades both cards of oneWordTwoCards, ending on the "All caught up" summary. */
    async function finishSession(user: ReturnType<typeof userEvent.setup>) {
      await screen.findByText('1 of 2');
      await user.keyboard(' ');
      await user.keyboard('3');
      await screen.findByText('2 of 2');
      await user.keyboard(' ');
      await user.keyboard('3');
      await screen.findByText('All caught up. Nothing is due right now.');
    }

    it('the summary shows the cards that came due and Review more, and focus moves to the heading', async () => {
      const word = await oneWordTwoCards();
      const user = await renderReview();
      await finishSession(user);

      const back = screen.getByRole('link', { name: 'Back to your words' });
      back.focus();
      await setDue(word.id, 'he-en', new Date(Date.now() - 1000).toISOString());
      comeBack();

      expect(await screen.findByText('1 more card due')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Review more' })).toBeInTheDocument();
      expect(screen.queryByText('All caught up. Nothing is due right now.')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Session done' })).toHaveFocus();
    });

    it('the summary keeps focus where it is when it is not on the part that changed', async () => {
      const word = await oneWordTwoCards();
      const user = await renderReview();
      await finishSession(user);

      const nav = within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Review' });
      nav.focus();
      await setDue(word.id, 'he-en', new Date(Date.now() - 1000).toISOString());
      comeBack();
      expect(await screen.findByText('1 more card due')).toBeInTheDocument();
      expect(nav).toHaveFocus();
    });

    it('the empty state starts a session when cards have come due, and Show answer gets the focus', async () => {
      const me = await ensureDefaultLearner();
      const word = await addWord(me.id, input(SEFER, 'book'));
      const later = new Date(Date.now() + DAY_MS).toISOString();
      await setDue(word.id, 'he-en', later);
      await setDue(word.id, 'en-he', later);
      await renderReview();
      expect(await screen.findByText(EMPTY)).toBeInTheDocument();

      screen.getByRole('link', { name: 'Back to your words' }).focus();
      await setDue(word.id, 'he-en', new Date(Date.now() - 1000).toISOString());
      comeBack();

      expect(await screen.findByText('1 of 1')).toBeInTheDocument();
      expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show answer' })).toHaveFocus();
    });

    it('pressing Review in the navigation updates the summary and the empty state at once', async () => {
      const word = await oneWordTwoCards();
      const user = await renderReview();
      await finishSession(user);
      const review = () => within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Review' });

      await setDue(word.id, 'he-en', new Date(Date.now() - 1000).toISOString());
      await user.click(review());
      expect(await screen.findByText('1 more card due')).toBeInTheDocument();
      expect(review()).toHaveFocus();

      // Nothing is due again: grade the card and leave the summary, then press Review on the empty state.
      await user.click(screen.getByRole('button', { name: 'Review more' }));
      await user.keyboard(' ');
      await user.keyboard('3');
      await screen.findByText('All caught up. Nothing is due right now.');
      await user.click(screen.getByRole('link', { name: 'Back to your words' }));
      await user.click(review());
      expect(await screen.findByText(EMPTY)).toBeInTheDocument();
      await setDue(word.id, 'en-he', new Date(Date.now() - 1000).toISOString());
      await user.click(review());
      expect(await screen.findByText('1 of 1')).toBeInTheDocument();
      expect(review()).toHaveFocus();
    });

    it('a session with cards left is not changed, restarted or reordered by a recount or by pressing Review', async () => {
      const word = await oneWordTwoCards();
      const user = await renderReview();
      await screen.findByText('1 of 2');
      await user.keyboard(' ');
      expect(screen.getByTestId('review-answer')).toBeInTheDocument();

      // Two more words come due while the learner is in the middle of a card.
      const me = await ensureDefaultLearner();
      await addWord(me.id, input(SEFER, 'book'));
      await setDue(word.id, 'he-en', new Date(Date.now() - 5000).toISOString());
      comeBack();
      await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Review' }));
      await new Promise((r) => setTimeout(r, 50));

      expect(screen.getByText('1 of 2')).toBeInTheDocument();
      expect(screen.getByTestId('review-answer')).toBeInTheDocument();
      expect(within(screen.getByTestId('review-answer')).getByText('to write')).toBeInTheDocument();
    });
  });

  it('after a failed save the grade buttons are scrolled clear of the bottom bar', async () => {
    await oneWordTwoCards();
    const user = await renderReview();
    await screen.findByText('1 of 2');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    const scrolled: string[] = [];
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element, options: unknown) {
      scrolled.push(`${this.getAttribute('aria-label')} ${JSON.stringify(options)}`);
    };
    const spy = vi.spyOn(db.reviews, 'put').mockRejectedValueOnce(new Error('disk full'));
    try {
      await user.click(screen.getByRole('button', { name: 'Good' }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(scrolled).toEqual(['Grade {"block":"nearest"}']);
    } finally {
      proto.scrollIntoView = before;
      spy.mockRestore();
    }
  });
});


describe('a sync while the learner is busy', () => {
  beforeEach(() => {
    vi.mocked(whenIdle).mockClear();
  });

  const A: AccountInfo = { accountId: 'acct-a', email: 'a@example.com', sessionEndsAt: '2027-01-01T00:00:00.000Z' };
  const LATER = '2026-12-10T00:00:00.000Z';
  const DOG = 'כֶּלֶב';

  function wordRow(id: string, learnerId: string, hebrew: string, english: string): SyncChange {
    const row = { id, learnerId, hebrew, searchKey: hebrew, english, partOfSpeech: 'noun', tags: [], createdAt: LATER, updatedAt: LATER };
    return { table: 'words', id, changedAt: LATER, row };
  }

  /** A signed-in, linked device whose server answers each pull with `server.changes`. */
  async function signedInDevice() {
    await saveSignedIn(A);
    await saveLink({ accountId: A.accountId, email: A.email, since: 0 });
    await db.outbox.clear();
    const server = { changes: [] as SyncChange[], seq: 0 };
    const api = {
      requestCode: vi.fn(),
      verifyCode: vi.fn(),
      me: vi.fn(),
      signOut: vi.fn(),
      push: vi.fn(async () => ({ seq: 0, rejected: [] })),
      pull: vi.fn(async () => ({ changes: server.changes, seq: server.seq })),
      deleteAccount: vi.fn(),
      lookUpPealim: vi.fn(),
    } as unknown as ApiClient;
    return { api, server };
  }

  /** A review with the answer of the first card showing, on a signed-in device. */
  async function answerShown() {
    const word = await oneWordTwoCards();
    const { api } = await signedInDevice();
    const user = userEvent.setup();
    render(<App router="memory" account="required" api={api} initialPath="/review" />);
    await screen.findByText('1 of 2');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await screen.findByRole('group', { name: 'Grade' });
    return { word, user };
  }

  /** The key graded nothing: after time enough for a save, the same card and no saved answer. */
  async function expectNotGraded(wordId: string) {
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect((await review(wordId, 'he-en')).repetitions).toBe(0);
  }

  async function expectGradedBy3(user: ReturnType<typeof userEvent.setup>, wordId: string) {
    await user.keyboard('3');
    expect(await screen.findByText('2 of 2')).toBeInTheDocument();
    await waitFor(async () => expect((await review(wordId, 'he-en')).repetitions).toBe(1));
  }

  it('grades nothing by key while the sign-out confirmation is open, and again after it is closed', async () => {
    const { word, user } = await answerShown();
    await openAccountMenu(user);
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign out?' });
    await user.keyboard('3');
    await expectNotGraded(word.id);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.keyboard('{Escape}');
    expect(document.querySelector('.account-panel')).toBeNull();
    await expectGradedBy3(user, word.id);
  });

  it('grades nothing by key while any dialog is open', async () => {
    const { word, user } = await answerShown();
    const dialog = document.body.appendChild(document.createElement('dialog'));
    dialog.setAttribute('open', '');
    await user.keyboard('3');
    await expectNotGraded(word.id);
    dialog.remove();
    await expectGradedBy3(user, word.id);
  });

  it('grades nothing by key while the account panel is open, with the focus on the pill or on Sign out', async () => {
    const { word, user } = await answerShown();
    await openAccountMenu(user);
    expect(learnerPill()).toHaveFocus();
    await user.keyboard('3');
    await expectNotGraded(word.id);
    act(() => screen.getByRole('button', { name: 'Sign out' }).focus());
    await user.keyboard('3');
    await expectNotGraded(word.id);
    await user.click(learnerPill());
    await expectGradedBy3(user, word.id);
  });

  it('does not show the answer by Space while the account panel is open', async () => {
    await oneWordTwoCards();
    const { api } = await signedInDevice();
    const user = userEvent.setup();
    render(<App router="memory" account="required" api={api} initialPath="/review" />);
    await screen.findByText('1 of 2');
    await openAccountMenu(user);
    act(() => learnerPill().blur());
    expect(document.body).toHaveFocus();
    await user.keyboard(' ');
    expect(screen.queryByRole('group', { name: 'Grade' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    act(() => learnerPill().blur());
    await user.keyboard(' ');
    expect(await screen.findByRole('group', { name: 'Grade' })).toBeInTheDocument();
  });

  /** Makes the next sync pull `changes`, and waits until the rows are stored. */
  async function pullNow(server: { changes: SyncChange[]; seq: number }, changes: SyncChange[], stored: () => Promise<unknown>) {
    server.changes = changes;
    server.seq += 1;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(async () => expect(await stored()).toBeTruthy());
  }

  /** The engine asked for the screen to reload; nothing may have reloaded it while the learner is busy. */
  async function settled() {
    await waitFor(() => expect(whenIdle).toHaveBeenCalled());
    expect(isBusy()).toBe(true);
    await act(async () => {
      await db.learners.count();
      await db.learners.count();
    });
  }

  it('keeps the card on screen, stores the pulled word at once and shows it after the review', async () => {
    const word = await oneWordTwoCards();
    const { api, server } = await signedInDevice();
    const user = userEvent.setup();
    render(<App router="memory" account="required" api={api} initialPath="/review" />);
    expect(await screen.findByText('1 of 2')).toBeInTheDocument();
    await waitFor(() => expect(api.pull).toHaveBeenCalled());

    await pullNow(server, [wordRow('w-dog', word.learnerId, DOG, 'dog')], () => db.words.get('w-dog'));
    // Let the engine finish its run and anything it would schedule.
    await settled();
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect(within(prompt()).getByText(KATAV)).toBeInTheDocument();
    expect(await db.words.get('w-dog')).toBeDefined();

    // Leaving the review lets the pending reload run: the new word shows.
    await user.click(screen.getByRole('link', { name: 'Words' }));
    expect(await screen.findByText('dog')).toBeInTheDocument();
  });

  it('keeps the session summary on screen after a sync', async () => {
    const word = await oneWordTwoCards();
    const { api, server } = await signedInDevice();
    const user = userEvent.setup();
    render(<App router="memory" account="required" api={api} initialPath="/review" />);
    await screen.findByText('1 of 2');
    for (let i = 0; i < 2; i += 1) {
      await user.click(screen.getByRole('button', { name: 'Show answer' }));
      await user.click(screen.getByRole('button', { name: 'Easy' }));
      // The grade is saved and the next card shown before the next turn looks for "Show answer".
      if (i === 0) await screen.findByText('2 of 2');
    }
    expect(await screen.findByRole('heading', { name: 'Session done' })).toBeInTheDocument();

    await pullNow(server, [wordRow('w-dog', word.learnerId, DOG, 'dog')], () => db.words.get('w-dog'));
    await settled();
    expect(screen.getByRole('heading', { name: 'Session done' })).toBeInTheDocument();
    expect(screen.getByText('You reviewed 2 cards.')).toBeInTheDocument();
  });

  it('keeps typed text in an open form when the word it edits is removed by a sync', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(KATAV, 'to write'));
    const { api, server } = await signedInDevice();
    const user = userEvent.setup();
    render(<App router="memory" account="required" api={api} initialPath={`/words/${word.id}`} />);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const english = screen.getByRole('textbox', { name: 'English' });
    await user.type(english, ' fast');
    await waitFor(() => expect(api.pull).toHaveBeenCalled());

    await pullNow(
      server,
      [{ table: 'words', id: word.id, changedAt: LATER, row: null }],
      async () => (await db.words.get(word.id)) === undefined,
    );
    await settled();
    expect(screen.getByRole('textbox', { name: 'English' })).toHaveValue('to write fast');
    expect(screen.queryByText('Word not found')).not.toBeInTheDocument();
  });
});
