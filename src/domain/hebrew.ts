// Hebrew text helpers. Pure functions; rules come from docs/HEBREW.md.

/**
 * Niqqud and cantillation code points, exactly as listed in docs/HEBREW.md:
 * - U+0591–U+05AF cantillation (te'amim)
 * - U+05B0–U+05BD sheva through meteg
 * - U+05BF rafe
 * - U+05C1–U+05C2 shin dot, sin dot
 * - U+05C4–U+05C5 upper dot, lower dot
 * - U+05C7 qamats qatan
 */
const MARKS = '\u0591-\u05AF\u05B0-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7';
const MARKS_GLOBAL = new RegExp(`[${MARKS}]`, 'g');
const MARKS_TEST = new RegExp(`[${MARKS}]`);

const HEBREW_LETTER = /[\u05D0-\u05EA]/;

const FINAL_TO_REGULAR: Readonly<Record<string, string>> = {
  '\u05DA': '\u05DB', // ך → כ
  '\u05DD': '\u05DE', // ם → מ
  '\u05DF': '\u05E0', // ן → נ
  '\u05E3': '\u05E4', // ף → פ
  '\u05E5': '\u05E6', // ץ → צ
};
const FINALS = /[\u05DA\u05DD\u05DF\u05E3\u05E5]/g;

/** Maqaf (U+05BE), geresh (U+05F3 and ASCII '), gershayim (U+05F4 and ASCII "). */
const SEARCH_PUNCTUATION = /[\u05BE\u05F3\u05F4'"]/g;

/** Removes niqqud and cantillation (the ranges in docs/HEBREW.md) and nothing else. */
export function stripNiqqud(s: string): string {
  return s.replace(MARKS_GLOBAL, '');
}

/** Maps final letters to their regular forms: ך→כ ם→מ ן→נ ף→פ ץ→צ. */
export function normalizeFinals(s: string): string {
  return s.replace(FINALS, (ch) => FINAL_TO_REGULAR[ch] ?? ch);
}

/**
 * Builds a search key: strips niqqud and cantillation, maps final letters,
 * drops maqaf, geresh and gershayim, lowercases Latin, and trims and
 * collapses whitespace.
 */
export function toSearchKey(s: string): string {
  return normalizeFinals(stripNiqqud(s))
    .replace(SEARCH_PUNCTUATION, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when any Hebrew letter (U+05D0–U+05EA) is present. */
export function hasHebrew(s: string): boolean {
  return HEBREW_LETTER.test(s);
}

/** True when any code point that `stripNiqqud` removes is present. */
export function hasNiqqud(s: string): boolean {
  return MARKS_TEST.test(s);
}

/**
 * True when two spellings are the same word to a learner: the same letters and, when both are
 * written with niqqud, the same niqqud.
 */
export function sameWord(a: string, b: string): boolean {
  if (toSearchKey(a) !== toSearchKey(b)) return false;
  return !hasNiqqud(a) || !hasNiqqud(b) || a.normalize('NFC') === b.normalize('NFC');
}
