// Decides whether Pealim's answer contains a word the engine built. Pure functions, no network.
// Niqqud rules come from docs/HEBREW.md.
import type { PealimEntry, PealimResult } from '../api';
import { normalizeFinals, stripNiqqud } from '../hebrew';
import type { Binyan } from '../types';
import type { Conjugation, NounCandidate } from './types';

/** A Pealim verb entry that matches a built verb. */
export interface VerbMatch {
  /** The Pealim entry. */
  entry: PealimEntry;
  /** Whether Pealim spells the word as the engine does. */
  spelling: 'same' | 'differs';
}

const SHVA = 0x05b0;
const HIRIQ = 0x05b4;
const TSERE = 0x05b5;
const QAMATS = 0x05b8;
const HOLAM = 0x05b9;
const HOLAM_HASER = 0x05ba;
const QUBUTS = 0x05bb;
const DAGESH = 0x05bc;
const QAMATS_QATAN = 0x05c7;

const DIRECTION_MARKS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const CANTILLATION = /[\u0591-\u05AF]/g;
const HEBREW_LETTER = /[\u05D0-\u05EA]/;
const APOSTROPHES = /['\u2018\u2019\u02BC\u05F3`\u00B4]/g;

interface Cluster {
  /** A Hebrew letter, or any other single character. */
  ch: string;
  /** The niqqud marks on it, sorted. */
  marks: number[];
}

function isLetter(ch: string | undefined): boolean {
  return ch !== undefined && HEBREW_LETTER.test(ch);
}

function clustersOf(text: string): Cluster[] {
  const out: Cluster[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const last = out[out.length - 1];
    const isMark = (code >= 0x05b0 && code <= 0x05bd) || code === 0x05bf || code === 0x05c1 || code === 0x05c2 || code === 0x05c4 || code === 0x05c5 || code === QAMATS_QATAN;
    if (isMark && last && isLetter(last.ch)) last.marks.push(code === QAMATS_QATAN ? QAMATS : code);
    else out.push({ ch, marks: [] });
  }
  for (const c of out) c.marks.sort((a, b) => a - b);
  return out;
}

function clean(text: string): string {
  return text.replace(DIRECTION_MARKS, '').replace(CANTILLATION, '').replace(/\s+/g, ' ').trim();
}

const isVowel = (m: number): boolean => (m >= 0x05b1 && m <= QUBUTS) || m === QAMATS_QATAN;
const hasVowel = (c: Cluster): boolean => c.marks.some(isVowel);
/** A consonant that carries no vowel and no shva (a dagesh or a shin dot is allowed). */
const isOpenConsonant = (c: Cluster | undefined): boolean =>
  c !== undefined && isLetter(c.ch) && !c.marks.some((m) => m >= SHVA && m <= QUBUTS);

/** A ו or י used as a vowel letter, not as a consonant. */
function isVowelLetter(cl: Cluster[], i: number): boolean {
  const c = cl[i];
  if (!c || (c.ch !== 'ו' && c.ch !== 'י')) return false;
  if (c.marks.length === 0) return true;
  if (c.ch !== 'ו' || !isOpenConsonant(cl[i - 1])) return false;
  return c.marks.includes(HOLAM) || c.marks.includes(HOLAM_HASER) || (c.marks.length === 1 && c.marks[0] === DAGESH);
}

// ---------------------------------------------------------------------------
// Search spellings
// ---------------------------------------------------------------------------

function fullSpelling(word: string, nifalInfinitive: boolean): string {
  const cl = clustersOf(clean(word));
  let out = '';
  cl.forEach((c, i) => {
    out += c.ch;
    if (!isLetter(c.ch)) return;
    const next = cl[i + 1];
    const nextIsLetter = next !== undefined && isLetter(next.ch);
    const vowelLetter = isVowelLetter(cl, i);
    // י after hiriq (or after the first tsere of a nif'al infinitive) before a dagesh or vowel;
    // a following consonant י takes the doubling below instead.
    const nextCarries = nextIsLetter && (next.marks.includes(DAGESH) || hasVowel(next) || (cl[i + 2]?.ch === 'ו' && isVowelLetter(cl, i + 2)));
    if (c.marks.includes(HIRIQ) && nextCarries && next.ch !== 'י') out += 'י';
    else if (nifalInfinitive && i === 1 && cl[0]?.ch === 'ל' && c.marks.includes(TSERE) && nextIsLetter && next.ch !== 'י') out += 'י';
    // ו after a holam or qubuts that is written without it.
    if (!vowelLetter && c.ch !== 'ו' && c.ch !== 'א' && (c.marks.includes(HOLAM) || c.marks.includes(QUBUTS)) && next?.ch !== 'ו') out += 'ו';
    // A consonant י or ו inside a word is doubled unless it sits next to a vowel letter.
    if (
      (c.ch === 'י' || c.ch === 'ו') &&
      !vowelLetter &&
      i > 0 &&
      nextIsLetter &&
      !(c.ch === 'י' && c.marks.includes(HIRIQ)) &&
      !isVowelLetter(cl, i - 1) &&
      !isVowelLetter(cl, i + 1)
    ) {
      out += c.ch;
    }
  });
  return out.replace(/[\u0591-\u05C7]/g, '');
}

function queriesFor(word: string | undefined, nifalInfinitive: boolean): string[] {
  if (!word) return [];
  const list = [fullSpelling(word, nifalInfinitive), stripNiqqud(clean(word))];
  return list.filter((q, i) => q !== '' && list.indexOf(q) === i);
}

/** The searches to try for a built verb, in order and without repeats; never shown. */
export function verbQueries(conjugation: Conjugation): string[] {
  const inf = conjugation.forms.infinitive?.hebrew;
  const word = inf ?? conjugation.forms.past3ms?.hebrew;
  return queriesFor(word, inf !== undefined && conjugation.facts.binyan === 'nifal');
}

/** The searches to try for a built noun, in order and without repeats; never shown. */
export function nounQueries(candidate: NounCandidate): string[] {
  return queriesFor(candidate.singular, false);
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
