// Import planning and saving: classifies parsed import rows against one learner's
// words, fills missing details from the seed list, and saves the chosen rows in one
// transaction. Every query is scoped to one learner; other learners are never read
// for duplicates and never changed.

import { addWord, db } from './db';
import { toSearchKey } from '../domain/hebrew';
import type { ImportRow } from '../domain/importParse';
import { findSeedWord } from '../domain/seed';
import type { WordInput } from '../domain/types';

export type ImportStatus = 'new' | 'duplicate' | 'problem';

export interface PlannedRow extends ImportRow {
  status: ImportStatus;
  /** Set only for `new` rows: the word that `saveImport` adds. */
  input?: WordInput;
}

/** The search keys of one learner's words. */
async function learnerSearchKeys(learnerId: string): Promise<Set<string>> {
  const words = await db.words.where('learnerId').equals(learnerId).toArray();
  return new Set(words.map((w) => w.searchKey));
}

/**
 * The word input for a new row: the row's own fields; `partOfSpeech` defaults to the
 * seed word's, else `'other'`; a missing `root`, `gender` or `binyan` is filled from
 * the seed word (and its family root) when `findSeedWord` finds one; `tags` defaults
 * to `[]`; `source` is left unset.
 */
function toWordInput(row: ImportRow): WordInput {
  const seed = findSeedWord(row.hebrew, row.partOfSpeech);
  const input: WordInput = {
    hebrew: row.hebrew,
    english: row.english,
    partOfSpeech: row.partOfSpeech ?? seed?.word.partOfSpeech ?? 'other',
    tags: row.tags ? [...row.tags] : [],
  };
  if (row.transliteration !== undefined) input.transliteration = row.transliteration;
  if (row.pattern !== undefined) input.pattern = row.pattern;
  if (row.notes !== undefined) input.notes = row.notes;

  const root = row.root ?? seed?.family.root;
  if (root !== undefined) input.root = root;
  const gender = row.gender ?? seed?.word.gender;
  if (gender !== undefined) input.gender = gender;
  const binyan = row.binyan ?? seed?.word.binyan;
  if (binyan !== undefined) input.binyan = binyan;
  return input;
}

/**
 * Classifies `rows` for `learnerId`, in the same order:
 * - `problem` when the row has a `problem`;
 * - `duplicate` when its search key equals one of this learner's words, or an
 *   earlier `new` row in the same list;
 * - otherwise `new`, with `input` set.
 */
export async function planImport(learnerId: string, rows: ImportRow[]): Promise<PlannedRow[]> {
  const keys = await learnerSearchKeys(learnerId);
  return rows.map((row): PlannedRow => {
    if (row.problem !== undefined) return { ...row, status: 'problem' };
    const key = toSearchKey(row.hebrew);
    if (keys.has(key)) return { ...row, status: 'duplicate' };
    keys.add(key);
    return { ...row, status: 'new', input: toWordInput(row) };
  });
}

/**
 * Adds every `new` row that has an `input` through `addWord`, with `source` (trimmed;
 * omitted when empty), inside one rw transaction over `words` and `reviews`: either
 * every word and its two review states are saved, or none are. Search keys are
 * checked again inside the transaction, and a row whose key the learner already has
 * (or that an earlier row in this save added) is skipped.
 */
export async function saveImport(
  learnerId: string,
  rows: PlannedRow[],
  source?: string,
): Promise<{ added: number }> {
  const trimmedSource = source?.trim() ?? '';
  return db.transaction('rw', db.words, db.reviews, async () => {
    const keys = await learnerSearchKeys(learnerId);
    let added = 0;
    for (const row of rows) {
      if (row.status !== 'new' || row.input === undefined) continue;
      const key = toSearchKey(row.input.hebrew);
      if (keys.has(key)) continue;
      const input: WordInput = { ...row.input };
      if (trimmedSource === '') delete input.source;
      else input.source = trimmedSource;
      await addWord(learnerId, input);
      keys.add(key);
      added += 1;
    }
    return { added };
  });
}
