// The everyday spelling of a pointed word: no niqqud, with the extra ו and י that stand in for it
// (דִּבּוּר is written דיבור). Pure functions; rules in docs/HEBREW.md, "Spelling without niqqud".

import type { Binyan } from '../types';
import type { FormSlot } from './types';

const SHVA = 0x05b0;
const HATAF_QAMATS = 0x05b3;
const HIRIQ = 0x05b4;
const TSERE = 0x05b5;
const SEGOL = 0x05b6;
const HOLAM = 0x05b9;
const HOLAM_HASER = 0x05ba;
const QUBUTS = 0x05bb;
const DAGESH = 0x05bc;
const PATAH = 0x05b7;
const QAMATS = 0x05b8;
const QAMATS_QATAN = 0x05c7;
const HEBREW_LETTER = /[\u05D0-\u05EA]/;

/** A Hebrew letter, or any other single character, with the niqqud marks on it, sorted. */
export interface Cluster {
  ch: string;
  marks: number[];
}

export function isLetter(ch: string | undefined): boolean {
  return ch !== undefined && HEBREW_LETTER.test(ch);
}

export function clustersOf(text: string): Cluster[] {
  const out: Cluster[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const last = out[out.length - 1];
    const isMark = (code >= 0x05b0 && code <= 0x05bd) || code === 0x05bf || code === 0x05c1 || code === 0x05c2 || code === 0x05c4 || code === 0x05c5 || code === QAMATS_QATAN;
    if (isMark && last && isLetter(last.ch)) last.marks.push(code);
    else out.push({ ch, marks: [] });
  }
  for (const c of out) c.marks.sort((a, b) => a - b);
  return out;
}

const isVowel = (m: number): boolean => (m >= 0x05b1 && m <= QUBUTS) || m === QAMATS_QATAN;
const hasVowel = (c: Cluster): boolean => c.marks.some(isVowel);

/** A consonant that carries no vowel and no shva (a dagesh or a shin dot is allowed). */
export const isOpenConsonant = (c: Cluster | undefined): boolean =>
  c !== undefined && isLetter(c.ch) && !c.marks.some((m) => m === SHVA || isVowel(m));

/** A ו or י used as a vowel letter, not as a consonant. */
export function isVowelLetter(cl: Cluster[], i: number): boolean {
  const c = cl[i];
  if (!c || (c.ch !== 'ו' && c.ch !== 'י')) return false;
  if (c.marks.length === 0) return true;
  if (c.ch !== 'ו' || !isOpenConsonant(cl[i - 1])) return false;
  return c.marks.includes(HOLAM) || c.marks.includes(HOLAM_HASER) || (c.marks.length === 1 && c.marks[0] === DAGESH);
}

/** נְסָגְתֶּם, יְכָלְתֶּם: in these past forms the qamats before the ending is a short "o". */
const SHORT_O_PAST = /\u05B8(?=\u05BC?[\u05D0-\u05EA]\u05B0\u05EA(?:\u05BC\u05B6|\u05B6\u05BC)[םן]$)/;

/**
 * The everyday spelling of a pointed word or phrase. A qamats that is a short "o" has to be written
 * as qamats qatan to get its ו, except in the past forms above. Text without niqqud comes back unchanged.
 */
export function plainSpelling(word: string): string {
  const cl = clustersOf(word.replace(SHORT_O_PAST, '\u05C7'));
  if (!cl.some((c) => c.marks.length > 0)) return word;
  // Two short "o" sounds in a row get one ו, after the first (צוהריים, הועמד).
  const hatafO = (i: number) => cl[i]?.marks.includes(HATAF_QAMATS) === true && !cl[i - 1]?.marks.some((m) => m === QAMATS || m === QAMATS_QATAN);
  let out = '';
  cl.forEach((c, i) => {
    const before = out[out.length - 1];
    out += c.ch;
    if (!isLetter(c.ch)) return;
    const next = cl[i + 1];
    const nextIsLetter = next !== undefined && isLetter(next.ch);
    const vowelLetter = isVowelLetter(cl, i);
    // י after an "i" in an open syllable, or before a doubled letter (דיבור, סיפר); not in מכתב.
    const nextCarries = nextIsLetter && (next.marks.includes(DAGESH) || hasVowel(next) || (cl[i + 2]?.ch === 'ו' && isVowelLetter(cl, i + 2)));
    if (c.marks.includes(HIRIQ) && nextCarries && next.ch !== 'י') out += 'י';
    // ו for every "o" and "u" written without one; a silent א after the "o" stands in for it (תאכל).
    const round = c.marks.includes(HOLAM) || c.marks.includes(QUBUTS) || c.marks.includes(QAMATS_QATAN) || hatafO(i) || (c.marks.includes(QAMATS) && nextIsLetter && next.marks.includes(HATAF_QAMATS));
    if (!vowelLetter && c.ch !== 'ו' && round && next?.ch !== 'ו' && !(next?.ch === 'א' && next.marks.length === 0 && isLetter(cl[i + 2]?.ch))) out += 'ו';
    // The ending of a pair is written יים (שעתיים, שמיים), but not in מים.
    const pair = c.ch === 'י' && c.marks.includes(HIRIQ) && i > 1 && isLetter(cl[i - 2]?.ch) && cl[i - 1]?.marks.includes(PATAH) === true && next?.ch === 'ם';
    // A ו or י that is a consonant is written twice inside a word, unless a vowel letter or a final ה is next to it.
    if (
      (c.ch === 'י' || c.ch === 'ו') &&
      !vowelLetter &&
      i > 0 &&
      nextIsLetter &&
      !(c.ch === 'י' && c.marks.includes(HIRIQ) && !pair) &&
      !round &&
      before !== c.ch &&
      !(c.ch === 'י' && before === 'ו') &&
      !isVowelLetter(cl, i - 1) &&
      !(cl[i - 1]?.ch === 'א' && cl[i - 1]?.marks.length === 0) &&
      !(isVowelLetter(cl, i + 1) && (c.ch === 'י' || next.ch === 'ו')) &&
      !(c.ch === 'י' && next.ch === 'ה' && next.marks.length === 0 && !c.marks.includes(DAGESH) && !isLetter(cl[i + 2]?.ch))
    ) {
      out += c.ch;
    }
  });
  return out.replace(/[\u0591-\u05C7]/g, '');
}

/** תָּכְנִית, קָרְבָּן: in a noun as the dictionary gives it, a qamats before a letter with shva is a short "o". */
const SHORT_O_NOUN = /\u05B8(?=\u05BC?[\u05C1\u05C2]?[\u05D0-\u05EA][\u05C1\u05C2]?\u05B0[\u05D0-\u05EA])/g;

/** The everyday spelling of a noun or an adjective, singular or plural, without endings of its own. */
export function plainNounSpelling(word: string): string {
  return plainSpelling(word.replace(SHORT_O_NOUN, '\u05C7'));
}

const NIFAL_PREFIXED = /^(infinitive|future|imperative)/;

/**
 * The everyday spelling of a verb form. Three places depend on the binyan and the tense, not on the niqqud alone:
 * - nif'al writes י after its prefix also where the vowel is "e" (להיעזר, תירשם, איסוג), but not in אכנס;
 * - hif'il never writes one after the ה of the past (הכיר, הציג);
 * - pi'el writes one in the past also where the vowel is "e" (בירך).
 */
export function plainVerbSpelling(hebrew: string, slot: FormSlot, binyan: Binyan): string {
  const plain = plainSpelling(hebrew);
  const [first, second] = clustersOf(hebrew);
  if (binyan === 'nifal' && NIFAL_PREFIXED.test(slot)) {
    const prefix = slot === 'infinitive' ? 2 : 1;
    const vowel = prefix === 2 ? second : first;
    const after = clustersOf(hebrew)[prefix];
    if (vowel?.marks.includes(TSERE) || (vowel?.marks.includes(SEGOL) && !after?.marks.includes(QAMATS))) return `${plain.slice(0, prefix)}י${plain.slice(prefix)}`;
  }
  if (binyan === 'hifil' && slot.startsWith('past') && plain.startsWith('הי') && first?.marks.includes(HIRIQ) && second?.ch !== 'י') return `ה${plain.slice(2)}`;
  if (binyan === 'piel' && slot.startsWith('past') && first?.marks.includes(TSERE) && second?.ch !== 'י') return `${plain.slice(0, 1)}י${plain.slice(1)}`;
  return plain;
}
