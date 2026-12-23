// Import planning and saving: classifies parsed import rows against one learner's
// words, fills missing details from the seed list, and saves the chosen rows in one
// transaction. Every query is scoped to one learner; other learners are never read
// for duplicates and never changed.

import { addWord, db } from './db';
import { hasNiqqud, toSearchKey } from '../domain/hebrew';
import type { ImportRow } from '../domain/importParse';
import { findSeedWord } from '../domain/seed';
import type { Word, WordInput } from '../domain/types';

export type ImportStatus = 'new' | 'duplicate' | 'problem';

export interface PlannedRow extends ImportRow {
  status: ImportStatus;
  /** Set only for `new` rows: the word that `saveImport` adds. */
  input?: WordInput;
}

export interface ImportOptions {
  /** When true, two vowelled spellings of the same letters are different words. Default false. */
  distinguishNiqqud?: boolean;
  /** Words of the learner that do not count as already known. Default none. */
  ignore?: (word: Word) => boolean;
}

/** The known words of one learner: Hebrew spellings by search key. */
type Known = Map<string, string[]>;

async function learnerKnown(learnerId: string, ignore: ImportOptions['ignore']): Promise<Known> {
  const words = await db.words.where('learnerId').equals(learnerId).toArray();
  const known: Known = new Map();
  for (const w of words) if (!ignore?.(w)) addKnown(known, w.searchKey, w.hebrew);
  return known;
}

function addKnown(known: Known, key: string, hebrew: string): void {
  const list = known.get(key);
  if (list) list.push(hebrew);
  else known.set(key, [hebrew]);
}

/**
 * Same search key and, with `distinguishNiqqud`, either side without niqqud or both
 * the same Hebrew after Unicode NFC normalisation.
 */
function isKnown(known: Known, key: string, hebrew: string, distinguishNiqqud: boolean): boolean {
  const list = known.get(key);
  if (!list) return false;
  if (!distinguishNiqqud) return true;
  const nfc = hebrew.normalize('NFC');
  return list.some((other) => !hasNiqqud(other) || !hasNiqqud(hebrew) || other.normalize('NFC') === nfc);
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
 *   earlier `new` row in the same list (with `distinguishNiqqud`, only when either
 *   side has no niqqud or both have the same Hebrew after NFC normalisation);
 * - otherwise `new`, with `input` set.
 */
export async function planImport(
  learnerId: string,
  rows: ImportRow[],
  options: ImportOptions = {},
): Promise<PlannedRow[]> {
  const distinguish = options.distinguishNiqqud === true;
  const known = await learnerKnown(learnerId, options.ignore);
  return rows.map((row): PlannedRow => {
    if (row.problem !== undefined) return { ...row, status: 'problem' };
    const key = toSearchKey(row.hebrew);
    if (isKnown(known, key, row.hebrew, distinguish)) return { ...row, status: 'duplicate' };
    addKnown(known, key, row.hebrew);
    return { ...row, status: 'new', input: toWordInput(row) };
  });
}

/**
 * Adds every `new` row that has an `input` through `addWord`, with `source` (trimmed;
 * omitted when empty), inside one rw transaction over `words`, `reviews`, the outbox and
 * `settings`: either every word, its two review states and their outbox rows are saved,
 * or none are. Duplicates are checked again inside the transaction (by search key, or
 * with `distinguishNiqqud` by key and vowelling), and a row the learner already has
 * (or that an earlier row in this save added) is skipped.
 */
export async function saveImport(
  learnerId: string,
  rows: PlannedRow[],
  source?: string,
  options: ImportOptions = {},
): Promise<{ added: number }> {
  const trimmedSource = source?.trim() ?? '';
  const distinguish = options.distinguishNiqqud === true;
  return db.transaction('rw', db.words, db.reviews, db.outbox, db.settings, async () => {
    const known = await learnerKnown(learnerId, options.ignore);
    let added = 0;
    for (const row of rows) {
      if (row.status !== 'new' || row.input === undefined) continue;
      const key = toSearchKey(row.input.hebrew);
      if (isKnown(known, key, row.input.hebrew, distinguish)) continue;
      const input: WordInput = { ...row.input };
      if (trimmedSource === '') delete input.source;
      else input.source = trimmedSource;
      await addWord(learnerId, input);
      addKnown(known, key, row.input.hebrew);
      added += 1;
    }
    return { added };
  });
}
