// Facts for the built-in verbs that the conjugation rules cannot guess from the letters.
// Values come from standard Hebrew grammar; the entries follow the seed's order.

import { parseRoot } from '../roots';
import type { Binyan } from '../types';
import type { VerbFacts } from './types';

type Entry = Omit<VerbFacts, 'root' | 'binyan'>;

function fact(root: string, binyan: Binyan, rest: Entry = {}): VerbFacts {
  const facts: VerbFacts = { root, binyan, ...rest };
  if (facts.sin) facts.sin = Object.freeze([...facts.sin]) as number[];
  return Object.freeze(facts);
}

// For hollow roots and roots ending in ה the future vowel is a placeholder, because the type has no value for it.
/** One entry per built-in verb (root and binyan), in the order of the seed. */
export const VERB_FACTS: readonly VerbFacts[] = Object.freeze([
  fact('כתב', 'paal', { futureVowel: 'o' }),
  fact('קרא', 'paal', { futureVowel: 'a' }),
  fact('למד', 'paal', { futureVowel: 'a' }),
  fact('למד', 'piel'),
  fact('אכל', 'paal', { futureVowel: 'a' }),
  fact('אכל', 'hifil'),
  fact('שתה', 'paal', { futureVowel: 'o' }),
  fact('הלכ', 'paal', { futureVowel: 'e', irregular: 'halakh' }),
  fact('הלכ', 'hitpael'),
  fact('דבר', 'piel'),
  fact('אהב', 'paal', { futureVowel: 'a' }),
  fact('ישב', 'paal', { futureVowel: 'e', firstLetter: 'drops', infinitive: 'short' }),
  fact('עבד', 'paal', { futureVowel: 'o' }),
  fact('שמר', 'paal', { futureVowel: 'o' }),
  fact('ספר', 'paal', { futureVowel: 'o' }),
  fact('ספר', 'piel'),
  fact('גדל', 'paal', { futureVowel: 'a', presentType: 'stativeE' }),
  fact('גדל', 'piel'),
  fact('קטנ', 'hifil'),
  fact('שמח', 'paal', { futureVowel: 'a', presentType: 'stativeE', sin: [0] }),
  fact('שמח', 'piel', { sin: [0] }),
  fact('ראה', 'paal', { futureVowel: 'a' }),
  fact('ראה', 'hifil', { irregular: 'hera' }),
  fact('ידע', 'paal', { futureVowel: 'e', firstLetter: 'drops', infinitive: 'short' }),
  fact('ידע', 'hifil', { firstLetter: 'drops' }),
  fact('נתנ', 'paal', { futureVowel: 'e', irregular: 'natan' }),
  fact('חשב', 'paal', { futureVowel: 'o', firstGuttural: 'closed' }),
  fact('חשב', 'piel'),
  fact('סגר', 'paal', { futureVowel: 'o' }),
  fact('סגר', 'nifal'),
  fact('פתח', 'paal', { futureVowel: 'a' }),
  fact('רצה', 'paal', { futureVowel: 'o' }),
  fact('עזר', 'paal', { futureVowel: 'o' }),
  fact('עזר', 'nifal'),
  fact('שאל', 'paal', { futureVowel: 'a' }),
  fact('שאל', 'hifil'),
  fact('יצא', 'paal', { futureVowel: 'e', firstLetter: 'drops', infinitive: 'short' }),
  fact('יצא', 'hifil', { firstLetter: 'drops' }),
  fact('בנה', 'paal', { futureVowel: 'o' }),
  fact('גור', 'paal', { futureVowel: 'o' }),
  fact('גור', 'hitpael'),
  fact('שלמ', 'piel'),
  fact('שלמ', 'hifil'),
  fact('יפה', 'piel'),
  fact('שמע', 'paal', { futureVowel: 'a' }),
  fact('שמע', 'hifil'),
  fact('נסע', 'paal', { futureVowel: 'a', firstLetter: 'merges', infinitive: 'regular' }),
  fact('שיר', 'paal', { futureVowel: 'o', middleVowel: 'i' }),
]);

/** The facts of a built-in verb; `root` may be written in any form `parseRoot` accepts. */
export function findVerbFacts(root: string, binyan: Binyan): VerbFacts | undefined {
  const bare = parseRoot(root);
  if (bare === null) return undefined;
  return VERB_FACTS.find((f) => f.root === bare && f.binyan === binyan);
}
