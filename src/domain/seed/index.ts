// Lookup helpers over the built-in root families. Pure functions.

import type { PartOfSpeech, RootFamily, SeedWord } from '../types';
import { toSearchKey } from '../hebrew';
import { parseRoot } from '../roots';
import { ROOT_FAMILIES } from './rootFamilies';

export { ROOT_FAMILIES };

interface Entry {
  family: RootFamily;
  word: SeedWord;
}

/** Canonical form for exact (niqqud-sensitive) comparison: NFC, trimmed. */
function exactForm(s: string): string {
  return s.normalize('NFC').trim();
}

const ENTRIES: readonly Entry[] = ROOT_FAMILIES.flatMap((family) =>
  family.words.map((word) => ({ family, word })),
);

const BY_EXACT = new Map<string, Entry>();
const BY_SEARCH_KEY = new Map<string, Entry[]>();
for (const entry of ENTRIES) {
  const exact = exactForm(entry.word.hebrew);
  if (!BY_EXACT.has(exact)) BY_EXACT.set(exact, entry);
  const key = toSearchKey(entry.word.hebrew);
  const list = BY_SEARCH_KEY.get(key);
  if (list) list.push(entry);
  else BY_SEARCH_KEY.set(key, [entry]);
}

/**
 * Finds the seed family for a root typed in any form `parseRoot` accepts
 * (`כתב`, `כ־ת־ב`, `כ.ת.ב`, with niqqud or final letters).
 */
export function findFamily(root: string): RootFamily | undefined {
  const parsed = parseRoot(root);
  if (parsed === null) return undefined;
  return ROOT_FAMILIES.find((family) => family.root === parsed);
}

/**
 * Finds a seed word for typed Hebrew. Preference order:
 * 1. a word whose full niqqud spelling equals the input exactly;
 * 2. among words with the same search key (niqqud and final letters ignored),
 *    the first whose part of speech equals `partOfSpeech`, when given;
 * 3. the first search-key match in family order.
 */
export function findSeedWord(
  hebrew: string,
  partOfSpeech?: PartOfSpeech,
): { family: RootFamily; word: SeedWord } | undefined {
  const exact = BY_EXACT.get(exactForm(hebrew));
  if (exact) return { family: exact.family, word: exact.word };

  const key = toSearchKey(hebrew);
  if (key === '') return undefined;
  const matches = BY_SEARCH_KEY.get(key);
  if (!matches || matches.length === 0) return undefined;

  const preferred =
    partOfSpeech === undefined
      ? undefined
      : matches.find((entry) => entry.word.partOfSpeech === partOfSpeech);
  const chosen = preferred ?? matches[0];
  return chosen ? { family: chosen.family, word: chosen.word } : undefined;
}

/** Every seed word with its root, in family order. */
export function allSeedWords(): Array<{ root: string; word: SeedWord }> {
  return ENTRIES.map((entry) => ({ root: entry.family.root, word: entry.word }));
}
