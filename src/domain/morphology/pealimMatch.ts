// Decides whether Pealim's answer contains a word the engine built. Pure functions, no network.
// Niqqud rules come from docs/HEBREW.md.
import type { PealimEntry, PealimResult } from '../api';
import { normalizeFinals, stripNiqqud } from '../hebrew';
import type { Binyan } from '../types';
import { clustersOf as readClusters, isOpenConsonant, plainNounSpelling, plainVerbSpelling, type Cluster } from './plainSpelling';
import type { Conjugation, NounCandidate } from './types';

/** A Pealim verb entry that matches a built verb. */
export interface VerbMatch {
  /** The Pealim entry. */
  entry: PealimEntry;
  /** Whether Pealim spells the word as the engine does. */
  spelling: 'same' | 'differs';
}

const HIRIQ = 0x05b4;
const TSERE = 0x05b5;
const HOLAM = 0x05b9;
const HOLAM_HASER = 0x05ba;
const QUBUTS = 0x05bb;
const DAGESH = 0x05bc;

const DIRECTION_MARKS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const CANTILLATION = /[\u0591-\u05AF]/g;
const APOSTROPHES = /['\u2018\u2019\u02BC\u05F3`\u00B4]/g;

/** Clusters with qamats qatan read as qamats: the two are not told apart when spellings are compared. */
const clustersOf = (text: string): Cluster[] => readClusters(text.replace(/\u05C7/g, '\u05B8'));

function clean(text: string): string {
  return text.replace(DIRECTION_MARKS, '').replace(CANTILLATION, '').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Search spellings
// ---------------------------------------------------------------------------

/** The everyday spelling, then the letters of the pointed word when they differ. */
const queriesFor = (plain: string, word: string): string[] => [plain, stripNiqqud(word)].filter((q, i, all) => q !== '' && all.indexOf(q) === i);

/** The searches to try for a built verb, in order and without repeats. */
export function verbQueries(conjugation: Conjugation): string[] {
  const slot = conjugation.forms.infinitive ? 'infinitive' : 'past3ms';
  const word = clean(conjugation.forms[slot]?.hebrew ?? '');
  return queriesFor(plainVerbSpelling(word, slot, conjugation.facts.binyan), word);
}

/** The searches to try for a built noun, in order and without repeats. */
export function nounQueries(candidate: NounCandidate): string[] {
  const word = clean(candidate.singular);
  return queriesFor(plainNounSpelling(word), word);
}

// ---------------------------------------------------------------------------
// Spelling comparison
// ---------------------------------------------------------------------------

function canonical(text: string): string {
  const cl = clustersOf(normalizeFinals(clean(text)));
  const dropped = new Set<number>();
  cl.forEach((c, i) => {
    let back = i - 1;
    while (back >= 0 && dropped.has(back)) back -= 1;
    const prev = cl[back];
    if (c.ch === 'ו' && isOpenConsonant(prev) && prev) {
      if (c.marks.includes(HOLAM) || c.marks.includes(HOLAM_HASER)) {
        prev.marks.push(HOLAM);
        dropped.add(i);
      } else if (c.marks.length === 1 && c.marks[0] === DAGESH) {
        prev.marks.push(QUBUTS);
        dropped.add(i);
      }
    }
    if (c.ch === 'ו' && c.marks.length === 0) {
      // A consonant ו written twice counts once, as for י.
      const next = cl[i + 1];
      if (next?.ch === 'ו' && next.marks.some((m) => m !== DAGESH)) dropped.add(i);
    } else if (c.ch === 'י' && c.marks.length === 0) {
      const next = cl[i + 1];
      const afterHiriqOrTsere = prev !== undefined && (prev.marks.includes(HIRIQ) || prev.marks.includes(TSERE));
      if (afterHiriqOrTsere || (next?.ch === 'י' && next.marks.length > 0)) dropped.add(i);
    }
  });
  return cl
    .filter((_, i) => !dropped.has(i))
    .map((c) => c.ch + [...c.marks].sort((a, b) => a - b).map((m) => String.fromCodePoint(m)).join(''))
    .join('');
}

/** True when two pointed words differ only in vowel-letter spelling, a doubled י or ו, mark order or qamats qatan; `~` splits alternatives. */
export function sameSpelling(a: string, b: string): boolean {
  const left = a.split('~').map(canonical);
  const right = b.split('~').map(canonical);
  return left.some((x) => right.includes(x));
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

function rootKey(root: string): string {
  return normalizeFinals(stripNiqqud(root)).replace(/[^\u05D0-\u05EA]/g, '');
}

const BINYAN_NAMES: Readonly<Record<string, Binyan>> = {
  paal: 'paal',
  piel: 'piel',
  nifal: 'nifal',
  hifil: 'hifil',
  hufal: 'hufal',
  hitpael: 'hitpael',
  pual: 'pual',
};

function binyanOf(partOfSpeech: string): Binyan | undefined {
  const name = /^verb\s*[\u2013\u2014-]\s*([a-z]+)/.exec(partOfSpeech.toLowerCase().replace(APOSTROPHES, '').trim())?.[1];
  return name ? BINYAN_NAMES[name] : undefined;
}

function allEntries(result: PealimResult): PealimEntry[] {
  return [...result.matches, ...result.others];
}

/** The Pealim verb entry of the same binyan and root, preferring one spelled like the built word; null when there is none. */
export function matchVerb(conjugation: Conjugation, result: PealimResult): VerbMatch | null {
  const root = rootKey(conjugation.facts.root);
  const word = conjugation.forms.infinitive?.hebrew ?? conjugation.forms.past3ms?.hebrew;
  const found = allEntries(result).filter((e) => binyanOf(e.partOfSpeech) === conjugation.facts.binyan && rootKey(e.root) === root);
  const same = word === undefined ? undefined : found.find((e) => sameSpelling(e.hebrew, word));
  const entry = same ?? found[0];
  return entry ? { entry, spelling: same ? 'same' : 'differs' } : null;
}

/** The Pealim noun or adjective entry of the same root and spelling as the candidate; null when there is none. */
export function matchNoun(candidate: NounCandidate, result: PealimResult): PealimEntry | null {
  const root = rootKey(candidate.root);
  const isNounLike = (pos: string): boolean => /^(noun|adjective)/i.test(pos.trim());
  return allEntries(result).find((e) => isNounLike(e.partOfSpeech) && rootKey(e.root) === root && sameSpelling(e.hebrew, candidate.singular)) ?? null;
}
