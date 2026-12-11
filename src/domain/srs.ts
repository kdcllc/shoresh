// Spaced-repetition scheduling (SM-2 style). Pure functions: the clock is always
// passed in as an argument and inputs are never mutated.

import type { ReviewDirection, ReviewGrade, ReviewState } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
const AGAIN_DELAY_MS = 10 * 60 * 1000;

export const INITIAL_EASE = 2.5;
export const MIN_EASE = 1.3;

/** Rounds to two decimals so repeated ease changes do not drift (2.5 − 0.2 = 2.3, not 2.3000000000000003). */
function roundEase(ease: number): number {
  return Math.round(ease * 100) / 100;
}

function lowerEase(ease: number, by: number): number {
  return Math.max(MIN_EASE, roundEase(ease - by));
}

/** A fresh review row for one word in one direction, due immediately. */
export function newReviewState(
  learnerId: string,
  wordId: string,
  direction: ReviewDirection,
  now: Date,
): ReviewState {
  return {
    id: `${wordId}:${direction}`,
    learnerId,
    wordId,
    direction,
    ease: INITIAL_EASE,
    intervalDays: 0,
    repetitions: 0,
    lapses: 0,
    dueAt: now.toISOString(),
  };
}

/** The interval a `good` grade gives: 1 day, then 3 days, then interval × ease. */
function goodInterval(state: ReviewState): number {
  if (state.repetitions === 0) return 1;
  if (state.repetitions === 1) return 3;
  return Math.round(state.intervalDays * state.ease);
}

/**
 * Applies one grade and returns a new state:
 * - `again`: repetitions 0, lapses + 1, interval 0, due in 10 minutes, ease − 0.2;
 * - `hard`: interval max(1, round(interval × 1.2)), ease − 0.15;
 * - `good`: interval 1, then 3, then round(interval × ease);
 * - `easy`: max(4, round(good interval × 1.3)), ease + 0.15.
 * Ease never drops below 1.3. Non-`again` grades add one repetition and are due
 * `interval` days after `now`.
 */
export function grade(state: ReviewState, g: ReviewGrade, now: Date): ReviewState {
  const nowMs = now.getTime();
  const lastReviewedAt = now.toISOString();

  if (g === 'again') {
    return {
      ...state,
      ease: lowerEase(state.ease, 0.2),
      intervalDays: 0,
      repetitions: 0,
      lapses: state.lapses + 1,
      dueAt: new Date(nowMs + AGAIN_DELAY_MS).toISOString(),
      lastReviewedAt,
    };
  }

  let intervalDays: number;
  let ease = state.ease;
  switch (g) {
    case 'hard':
      intervalDays = Math.max(1, Math.round(state.intervalDays * 1.2));
      ease = lowerEase(state.ease, 0.15);
      break;
    case 'good':
      intervalDays = goodInterval(state);
      break;
    case 'easy':
      intervalDays = Math.max(4, Math.round(goodInterval(state) * 1.3));
      ease = roundEase(state.ease + 0.15);
      break;
  }

  return {
    ...state,
    ease,
    intervalDays,
    repetitions: state.repetitions + 1,
    dueAt: new Date(nowMs + intervalDays * DAY_MS).toISOString(),
    lastReviewedAt,
  };
}

/** True when the state's due time is at or before `now`. */
export function isDue(state: ReviewState, now: Date): boolean {
  return Date.parse(state.dueAt) <= now.getTime();
}
