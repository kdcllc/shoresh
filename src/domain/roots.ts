// Root and binyan helpers. Pure functions; rules come from docs/HEBREW.md.

import type { Binyan } from './types';
import { normalizeFinals, stripNiqqud } from './hebrew';

const MAQAF = '\u05BE';

/** Separators accepted between root letters: dot, hyphen, maqaf and whitespace. */
const ROOT_SEPARATORS = /[.\-\u05BE\s]/g;
const HEBREW_LETTERS_ONLY = /^[\u05D0-\u05EA]+$/;

/**
 * Parses a typed root such as `כתב`, `כ.ת.ב`, `כ-ת-ב`, `כ־ת־ב` or `כ ת ב`
 * (niqqud and final letters allowed) into its bare letters, e.g. `ערך` → `ערכ`.
 * Returns null for empty input, any non-Hebrew letter, or fewer than 3 or
 * more than 4 letters.
 */
export function parseRoot(input: string): string | null {
  const letters = normalizeFinals(stripNiqqud(input).replace(ROOT_SEPARATORS, ''));
  if (!HEBREW_LETTERS_ONLY.test(letters)) return null;
  const count = Array.from(letters).length;
  if (count < 3 || count > 4) return null;
  return letters;
}

/** Displays a stored root with maqaf between its letters: `כתב` → `כ־ת־ב`. */
export function formatRoot(root: string): string {
  return Array.from(root).join(MAQAF);
}

export const BINYANIM: ReadonlyArray<{ id: Binyan; name: string; hebrew: string }> = Object.freeze([
  { id: 'paal', name: "Pa'al", hebrew: 'פָּעַל' },
  { id: 'nifal', name: "Nif'al", hebrew: 'נִפְעַל' },
  { id: 'piel', name: "Pi'el", hebrew: 'פִּעֵל' },
  { id: 'pual', name: "Pu'al", hebrew: 'פֻּעַל' },
  { id: 'hifil', name: "Hif'il", hebrew: 'הִפְעִיל' },
  { id: 'hufal', name: "Huf'al", hebrew: 'הֻפְעַל' },
  { id: 'hitpael', name: "Hitpa'el", hebrew: 'הִתְפַּעֵל' },
]);

/** Returns `"<name> (<hebrew>)"`, e.g. `Pa'al (פָּעַל)`. */
export function binyanLabel(id: Binyan): string {
  const binyan = BINYANIM.find((b) => b.id === id);
  return binyan ? `${binyan.name} (${binyan.hebrew})` : id;
}

/** Link to search a root on pealim.com (linked only; the app never fetches it). */
export function pealimSearchUrl(root: string): string {
  return `https://www.pealim.com/search/?q=${encodeURIComponent(root)}`;
}
