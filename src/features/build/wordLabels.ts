// The label of a built word and the Pealim match behind it. Pure functions.

import type { PealimEntry, PealimResult } from '../../domain/api';
import type { SeedWord } from '../../domain/types';
import type { CheckState } from './useWordCheck';

export interface Match {
  entry: PealimEntry;
  spelling: 'same' | 'differs';
}

export interface View {
  id: string;
  seed?: SeedWord;
  match: Match | null;
  check?: CheckState;
}

/** The best Pealim match among the answers of a word: one spelled like ours first. */
export function bestMatch(check: CheckState | undefined, find: (r: PealimResult) => Match | null): Match | null {
  let best: Match | null = null;
  for (const result of check?.results ?? []) {
    const m = find(result);
    if (m && (best === null || (m.spelling === 'same' && best.spelling === 'differs'))) best = m;
  }
  return best;
}

/** True while a word waits for an answer, between its two searches too. */
export const isChecking = (check: CheckState | undefined): boolean => check?.state === 'loading' || check?.state === 'waiting';

/** The short label of a word, for lists of words. */
export function labelOf(view: View): string {
  if (view.seed) return 'Built-in word';
  if (view.match) return view.match.spelling === 'same' ? 'Found on Pealim' : 'Found on Pealim, spelled differently';
  if (isChecking(view.check)) return 'Checking…';
  if (view.check?.state === 'done') return 'Not found on Pealim';
  return 'Possible word, not confirmed';
}
