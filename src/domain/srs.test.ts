import { describe, expect, it } from 'vitest';
import { grade, isDue, newReviewState } from './srs';
import type { ReviewState } from './types';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

const at = (ms: number): Date => new Date(NOW.getTime() + ms);
const daysAfter = (base: Date, days: number): string =>
  new Date(base.getTime() + days * DAY_MS).toISOString();

function state(overrides: Partial<ReviewState> = {}): ReviewState {
  return { ...newReviewState('learner-1', 'word-1', 'he-en', NOW), ...overrides };
}

describe('newReviewState', () => {
  it('starts at ease 2.5 with no history and is due now', () => {
    expect(newReviewState('learner-1', 'word-1', 'en-he', NOW)).toEqual({
      id: 'word-1:en-he',
      learnerId: 'learner-1',
      wordId: 'word-1',
      direction: 'en-he',
      ease: 2.5,
      intervalDays: 0,
      repetitions: 0,
      lapses: 0,
      dueAt: '2026-12-11T12:00:00.000Z',
    });
  });
});

describe('grade', () => {
  it('again: resets repetitions, adds a lapse, lowers ease by 0.2 and is due in 10 minutes', () => {
    const before = state({ ease: 2.5, intervalDays: 8, repetitions: 3, lapses: 1 });
    const after = grade(before, 'again', NOW);
    expect(after).toEqual({
      ...before,
      ease: 2.3,
      intervalDays: 0,
      repetitions: 0,
      lapses: 2,
      dueAt: '2026-12-11T12:10:00.000Z',
      lastReviewedAt: NOW.toISOString(),
    });
  });

  it('hard: interval max(1, round(interval × 1.2)), ease − 0.15, one more repetition', () => {
    const fromZero = grade(state(), 'hard', NOW);
    expect(fromZero.intervalDays).toBe(1);
    expect(fromZero.ease).toBe(2.35);
    expect(fromZero.repetitions).toBe(1);
    expect(fromZero.lapses).toBe(0);
    expect(fromZero.dueAt).toBe(daysAfter(NOW, 1));

    const fromTen = grade(state({ intervalDays: 10, repetitions: 4 }), 'hard', NOW);
    expect(fromTen.intervalDays).toBe(12);
    expect(fromTen.repetitions).toBe(5);
    expect(fromTen.dueAt).toBe(daysAfter(NOW, 12));
  });

  it('good: 1 day after the first review, 3 after the second, then round(interval × ease)', () => {
    const first = grade(state(), 'good', NOW);
    expect(first.intervalDays).toBe(1);
    expect(first.repetitions).toBe(1);
    expect(first.ease).toBe(2.5);

    const second = grade(first, 'good', NOW);
    expect(second.intervalDays).toBe(3);
    expect(second.repetitions).toBe(2);

    const third = grade(second, 'good', NOW);
    expect(third.intervalDays).toBe(8); // round(3 × 2.5) = round(7.5)
    expect(third.repetitions).toBe(3);
    expect(third.dueAt).toBe(daysAfter(NOW, 8));
    expect(third.lastReviewedAt).toBe(NOW.toISOString());
  });

  it('easy: good interval × 1.3 rounded, at least 4 days, and ease + 0.15', () => {
    const first = grade(state(), 'easy', NOW);
    expect(first.intervalDays).toBe(4); // round(1 × 1.3) = 1 → minimum 4
    expect(first.ease).toBe(2.65);
    expect(first.repetitions).toBe(1);
    expect(first.dueAt).toBe(daysAfter(NOW, 4));

    const second = grade(state({ repetitions: 1, intervalDays: 1 }), 'easy', NOW);
    expect(second.intervalDays).toBe(4); // round(3 × 1.3) = 4

    const later = grade(state({ repetitions: 2, intervalDays: 10, ease: 2.5 }), 'easy', NOW);
    expect(later.intervalDays).toBe(33); // round(round(10 × 2.5) × 1.3) = round(32.5)
    expect(later.ease).toBe(2.65);
  });

  it('never lowers ease below 1.3', () => {
    expect(grade(state({ ease: 1.4 }), 'again', NOW).ease).toBe(1.3);
    expect(grade(state({ ease: 1.3 }), 'again', NOW).ease).toBe(1.3);
    expect(grade(state({ ease: 1.4 }), 'hard', NOW).ease).toBe(1.3);
    expect(grade(state({ ease: 1.3 }), 'hard', NOW).ease).toBe(1.3);

    let s = state();
    for (let i = 0; i < 20; i += 1) s = grade(s, 'again', NOW);
    expect(s.ease).toBe(1.3);
    expect(s.lapses).toBe(20);
  });

  it('follows a realistic sequence of reviews', () => {
    let s = state();
    let now = NOW;
    const seen: Array<{ interval: number; ease: number; reps: number }> = [];
    for (const g of ['good', 'good', 'good', 'again', 'good', 'hard', 'easy'] as const) {
      s = grade(s, g, now);
      seen.push({ interval: s.intervalDays, ease: s.ease, reps: s.repetitions });
      now = new Date(Date.parse(s.dueAt));
    }
    expect(seen).toEqual([
      { interval: 1, ease: 2.5, reps: 1 },
      { interval: 3, ease: 2.5, reps: 2 },
      { interval: 8, ease: 2.5, reps: 3 },
      { interval: 0, ease: 2.3, reps: 0 },
      { interval: 1, ease: 2.3, reps: 1 },
      { interval: 1, ease: 2.15, reps: 2 }, // max(1, round(1 × 1.2))
      { interval: 4, ease: 2.3, reps: 3 }, // max(4, round(round(1 × 2.15) × 1.3)) = max(4, 3)
    ]);
    expect(s.lapses).toBe(1);
  });

  it('does not mutate its input', () => {
    const before = state({ intervalDays: 5, repetitions: 2 });
    const snapshot = structuredClone(before);
    const frozen = Object.freeze({ ...before });
    for (const g of ['again', 'hard', 'good', 'easy'] as const) {
      const after = grade(before, g, NOW);
      expect(after).not.toBe(before);
      grade(frozen, g, NOW);
    }
    expect(before).toEqual(snapshot);
  });
});

describe('isDue', () => {
  it('is true at and after dueAt and false before it', () => {
    const s = state({ dueAt: NOW.toISOString() });
    expect(isDue(s, at(-1))).toBe(false);
    expect(isDue(s, NOW)).toBe(true);
    expect(isDue(s, at(1))).toBe(true);
  });

  it('a card graded good is not due until its interval has passed', () => {
    const s = grade(state(), 'good', NOW);
    expect(isDue(s, at(DAY_MS - 1))).toBe(false);
    expect(isDue(s, at(DAY_MS))).toBe(true);
  });

  it('a card graded again is due again after 10 minutes', () => {
    const s = grade(state(), 'again', NOW);
    expect(isDue(s, at(10 * 60 * 1000 - 1))).toBe(false);
    expect(isDue(s, at(10 * 60 * 1000))).toBe(true);
  });
});
