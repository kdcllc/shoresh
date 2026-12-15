// Root classes and the default facts of a root (what the engine assumes when nothing is known).
// Pure functions. The rules are standard Hebrew grammar; spelling follows docs/HEBREW.md.

import { parseRoot } from '../roots';
import type { Binyan } from '../types';
import type { IrregularId, VerbFacts } from './types';
import { VERB_FACTS } from './verbFacts';

/** A class of root the engine builds in its own way. A root can have more than one. */
export type RootClass =
  | 'strong'
  | 'firstGuttural'
  | 'firstResh'
  | 'middleGuttural'
  | 'lastGuttural'
  | 'lastAlef'
  | 'lastHe'
  | 'firstNun'
  | 'firstYod'
  | 'hollow'
  | 'doubled'
  | 'fourLetter';

const GUTTURALS = 'אהחע';
/** The first-א verbs whose א is silent in the pa'al future. */
export const SILENT_ALEF_ROOTS: readonly string[] = ['אכל', 'אמר', 'אבד', 'אפה', 'אבה', 'אהב'];
const YOD_DROPS = ['ישב', 'ירד', 'ילד', 'יצא', 'ידע'];
const YOD_MERGES = ['יצג', 'יצב', 'יצת'];

/** Roots whose ש is a שׂ, with the place of the letter. */
const SIN_ROOTS: Readonly<Record<string, number>> = { עשה: 1, נשא: 1, שנא: 0, שחק: 0, שימ: 0, שיח: 0 };
/** Hollow roots whose middle ו is a consonant in pi'el, pu'al and hitpa'el (כִּוֵּן). */
const VAV_ROOTS: readonly string[] = ['כונ', 'דוח', 'שוק', 'תוכ', 'נוט', 'גונ', 'צות', 'עות', 'זוג', 'סוג', 'כוצ'];
/** Middle-י roots whose pi'el, pu'al and hitpa'el are polel (שׁוֹרֵר, הִתְבּוֹנֵן, שׂוֹחֵחַ, הִתְלוֹצֵץ). */
const POLEL_YOD_ROOTS: readonly string[] = ['שיר', 'בינ', 'שיח', 'ליצ'];
const STATIVE_E_ROOTS: readonly string[] = ['צמא', 'מלא', 'ירא', 'מות', 'רזה', 'כלה'];
/** Last-א roots whose pa'al past has tsere (צָמֵא, שָׂנֵא) whatever their present type. */
export const TSERE_PAST_ROOTS: readonly string[] = ['צמא', 'מלא', 'שנא', 'ירא'];

const IRREGULAR_ROOTS: Readonly<Record<string, IrregularId>> = {
  לקח: 'lakach',
  אמר: 'amar',
  היה: 'haya',
  חיה: 'chaya',
  יכל: 'yakhol',
  הלכ: 'halakh',
  נתנ: 'natan',
};

/** True when the middle letter of a three-letter root is a vowel letter: ו or י with a last letter that is not ה. */
export function isHollow(letters: readonly string[]): boolean {
  return letters.length === 3 && 'וי'.includes(letters[1] as string) && letters[2] !== 'ה';
}

/** Takes facts and gives the classes of the root: first letter, then middle, then last; `strong` when none applies. */
export function classify(facts: Pick<VerbFacts, 'root'>): RootClass[] {
  const L = Array.from(facts.root);
  if (L.length === 4) return ['fourLetter'];
  const out: RootClass[] = [];
  if (L.length !== 3) return ['strong'];
  const [a, b, c] = L as [string, string, string];
  if (GUTTURALS.includes(a)) out.push('firstGuttural');
  else if (a === 'ר') out.push('firstResh');
  else if (a === 'נ') out.push('firstNun');
  else if (a === 'י') out.push('firstYod');
  if (isHollow(L)) out.push('hollow');
  else if (b === c && c !== 'ה') out.push('doubled');
  else if ('אהחער'.includes(b)) out.push('middleGuttural');
  if (c === 'ה') out.push('lastHe');
  else if (c === 'א') out.push('lastAlef');
  else if ('חע'.includes(c)) out.push('lastGuttural');
  return out.length === 0 ? ['strong'] : out;
}

/** The `sin` of a built-in verb of the root, in any binyan. */
export function builtInSin(root: string): number[] | undefined {
  const hit = VERB_FACTS.find((f) => f.root === root && f.sin !== undefined);
  return hit?.sin ? [...hit.sin] : undefined;
}

/** What a first י does in a root. */
function yodType(root: string): 'drops' | 'merges' | 'stays' {
  if (YOD_DROPS.includes(root)) return 'drops';
  if (YOD_MERGES.includes(root)) return 'merges';
  return 'stays';
}

/** Takes a root (any form `parseRoot` accepts) and a binyan; gives the facts the engine assumes for it. */
export function defaultFacts(root: string, binyan: Binyan): VerbFacts {
  const bare = parseRoot(root) ?? root;
  const L = Array.from(bare);
  const hollow = isHollow(L);
  const [a, b, c] = L;
  let firstLetter: NonNullable<VerbFacts['firstLetter']> = 'stays';
  if (a === 'נ' && !hollow && b !== undefined && !GUTTURALS.includes(b)) firstLetter = 'merges';
  if (a === 'י' && !hollow) firstLetter = yodType(bare);

  let futureVowel: NonNullable<VerbFacts['futureVowel']> = 'o';
  if (a === 'י' && firstLetter === 'drops') futureVowel = 'e';
  else if (
    (a === 'י' && firstLetter === 'stays') ||
    SILENT_ALEF_ROOTS.includes(bare) ||
    (b !== undefined && GUTTURALS.includes(b)) ||
    (c !== undefined && c !== 'ה' && GUTTURALS.includes(c))
  ) {
    futureVowel = 'a';
  }

  const facts: VerbFacts = {
    root: bare,
    binyan,
    futureVowel,
    infinitive: firstLetter === 'drops' && a === 'י' ? 'short' : 'regular',
    infinitiveVowel: 'o',
    presentType: STATIVE_E_ROOTS.includes(bare) && binyan === 'paal' ? 'stativeE' : 'active',
    firstLetter,
    firstGuttural: a === 'ח' && (binyan === 'nifal' || binyan === 'hifil' || binyan === 'hufal') ? 'closed' : 'open',
    middleVowel: b === 'י' ? 'i' : bare === 'בוא' ? 'o' : 'u',
    intensive: hollow ? (VAV_ROOTS.includes(bare) ? 'vav' : b === 'י' && !POLEL_YOD_ROOTS.includes(bare) ? 'doubled' : 'polel') : 'doubled',
    lengthens: false,
  };
  const sin = builtInSin(bare) ?? (SIN_ROOTS[bare] !== undefined ? [SIN_ROOTS[bare] as number] : undefined);
  if (sin) facts.sin = sin;
  const irregular = IRREGULAR_ROOTS[bare];
  if (irregular && binyan === 'paal') facts.irregular = irregular;
  if (bare === 'ראה' && binyan === 'hifil') facts.irregular = 'hera';
  return facts;
}
