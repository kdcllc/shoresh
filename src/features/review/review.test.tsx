import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../App';
import { addWord, db, ensureDefaultLearner, saveReview } from '../../data/db';
import type { ReviewDirection, ReviewState, WordInput } from '../../domain/types';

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
    expect(grades.map((b) => b.textContent)).toEqual(['Again', 'Hard', 'Good', 'Easy']);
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

  it('shows the empty state after the last card is graded', async () => {
    const word = await oneWordTwoCards();
    const user = await renderReview();
    await screen.findByText('1 of 2');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Easy' }));
    await screen.findByText('2 of 2');
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Hard' }));

    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(screen.getByText('You have 1 word.')).toBeInTheDocument();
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
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    const again = await review(word.id, 'en-he');
    expect(again.lapses).toBe(1);
    expect(again.repetitions).toBe(0);
  });
});
