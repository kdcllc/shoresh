// Whether the learner already has a noun or one of its forms. "Book" and "book of" are written the
// same (סֵפֶר), so there the English tells them apart.

import { sameWord } from './hebrew';
import { nounFormEnglish, type NounForms, type NounFormSlot } from './morphology/nounForms';
import type { Word } from './types';

export type OwnedWord = Pick<Word, 'hebrew' | 'english'>;

const sameEnglish = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** True for a saved word that is the "book of" form of `english`, not the word itself. */
export function isConstructOf(word: OwnedWord, english: string): boolean {
  return sameEnglish(word.english, nounFormEnglish('s.construct', english));
}

/** Whether the learner has this word. Its own "of" form, spelled the same, does not count. */
export function ownsWord(words: readonly OwnedWord[], hebrew: string, english: string): boolean {
  return words.some((w) => sameWord(w.hebrew, hebrew) && !isConstructOf(w, english));
}

/** Whether the learner has this form of a noun. A form spelled like the noun, or like another form of it, must match in English too. */
export function ownsNounForm(words: readonly OwnedWord[], noun: { hebrew: string; english: string; forms: NounForms }, slot: NounFormSlot): boolean {
  const hebrew = noun.forms.forms[slot]?.hebrew;
  if (hebrew === undefined) return false;
  const shared =
    sameWord(hebrew, noun.hebrew) || Object.entries(noun.forms.forms).some(([other, form]) => other !== slot && sameWord(form.hebrew, hebrew));
  return words.some((w) => sameWord(w.hebrew, hebrew) && (!shared || sameEnglish(w.english, nounFormEnglish(slot, noun.english))));
}
