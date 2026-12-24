// The English of one conjugated verb form, derived from the verb's English meaning. Pure functions.

import { IRREGULAR_THIRD_PERSON, IRREGULAR_VERBS } from './englishVerbs';
import type { FormSlot } from './types';

type Person = '1s' | '2s' | '3ms' | '3fs' | '1p' | '2p' | '3p';

type Cell =
  | { kind: 'infinitive' }
  | { kind: 'presentSingular' }
  | { kind: 'presentPlural' }
  | { kind: 'past' | 'future' | 'imperative'; person: Person };

const PERSONS: Readonly<Record<Person, { subject: string; reflexive: string; possessive: string }>> = {
  '1s': { subject: 'I', reflexive: 'myself', possessive: 'my' },
  '2s': { subject: 'you', reflexive: 'yourself', possessive: 'your' },
  '3ms': { subject: 'he', reflexive: 'himself', possessive: 'his' },
  '3fs': { subject: 'she', reflexive: 'herself', possessive: 'her' },
  '1p': { subject: 'we', reflexive: 'ourselves', possessive: 'our' },
  '2p': { subject: 'you', reflexive: 'yourselves', possessive: 'your' },
  '3p': { subject: 'they', reflexive: 'themselves', possessive: 'their' },
};

function cellOf(slot: FormSlot): Cell {
  switch (slot) {
    case 'infinitive': return { kind: 'infinitive' };
    case 'presentMs':
    case 'presentFs': return { kind: 'presentSingular' };
    case 'presentMp':
    case 'presentFp': return { kind: 'presentPlural' };
    case 'past1s': return { kind: 'past', person: '1s' };
    case 'past2ms':
    case 'past2fs': return { kind: 'past', person: '2s' };
    case 'past3ms': return { kind: 'past', person: '3ms' };
    case 'past3fs': return { kind: 'past', person: '3fs' };
    case 'past1p': return { kind: 'past', person: '1p' };
    case 'past2mp':
    case 'past2fp': return { kind: 'past', person: '2p' };
    case 'past3p': return { kind: 'past', person: '3p' };
    case 'future1s': return { kind: 'future', person: '1s' };
    case 'future2ms':
    case 'future2fs': return { kind: 'future', person: '2s' };
    case 'future3ms': return { kind: 'future', person: '3ms' };
    case 'future3fs': return { kind: 'future', person: '3fs' };
    case 'future1p': return { kind: 'future', person: '1p' };
    case 'future2mp':
    case 'future2fp': return { kind: 'future', person: '2p' };
    case 'future3mp':
    case 'future3fp': return { kind: 'future', person: '3p' };
    case 'imperativeMs':
    case 'imperativeFs': return { kind: 'imperative', person: '2s' };
    case 'imperativeP':
    case 'imperativeFp': return { kind: 'imperative', person: '2p' };
  }
}

function pastOf(base: string): string {
  const irregular = Object.hasOwn(IRREGULAR_VERBS, base) ? IRREGULAR_VERBS[base] : undefined;
  if (irregular) return irregular.past;
  if (base.endsWith('e')) return `${base}d`;
  if (/[^aeiou]y$/.test(base)) return `${base.slice(0, -1)}ied`;
  // One syllable, consonant-vowel-consonant: "stop" → "stopped".
  if (/^(?:[^aeiou]*qu|[^aeiou]*)[aeiou][^aeiouwxy]$/.test(base)) return `${base}${base.slice(-1)}ed`;
  return `${base}ed`;
}

function thirdPersonOf(base: string): string {
  const irregular = Object.hasOwn(IRREGULAR_THIRD_PERSON, base) ? IRREGULAR_THIRD_PERSON[base] : undefined;
  if (irregular) return irregular;
  if (/[^aeiou]y$/.test(base)) return `${base.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh|o)$/.test(base)) return `${base}es`;
  return `${base}s`;
}

/** The senses of a meaning: split at "," and ";" outside parentheses, each with the separator after it. */
function splitSenses(meaning: string): Array<{ text: string; separator: string }> {
  const senses: Array<{ text: string; separator: string }> = [];
  let depth = 0;
  let text = '';
  for (const char of meaning.replace(/\s+/g, ' ')) {
    if (char === '(') depth += 1;
    else if (char === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (char === ',' || char === ';')) {
      senses.push({ text: text.trim(), separator: char });
      text = '';
    } else {
      text += char;
    }
  }
  senses.push({ text: text.trim(), separator: '' });
  return senses.filter((sense) => sense.text !== '');
}

function inflect(cell: Cell, phrase: string): string {
  if (cell.kind === 'infinitive') return `to ${phrase}`;
  const [, head = '', rest = ''] = /^([^\s(]*)(.*)$/.exec(phrase) ?? [];
  const isBe = head === 'be';
  if (cell.kind === 'presentSingular') {
    return isBe ? `is / am / are${rest}` : `${thirdPersonOf(head)}${rest} / ${head}${rest}`;
  }
  if (cell.kind === 'presentPlural') return isBe ? `are${rest}` : phrase;

  const { subject, reflexive, possessive } = PERSONS[cell.person];
  const owner = cell.kind === 'imperative' ? 'your' : possessive;
  const tail = rest.replace(/\boneself\b/g, reflexive).replace(/\bone['’]s\b/g, owner);
  switch (cell.kind) {
    case 'imperative':
      return `${head}${tail}!`;
    case 'future':
      return `${subject} will ${head}${tail}`;
    case 'past': {
      const past = isBe && subject !== 'I' && subject !== 'he' && subject !== 'she' ? 'were' : pastOf(head);
      return `${subject} ${past}${tail}`;
    }
  }
}

/**
 * The English of one form: "to write; to compose" in `past1s` is "I wrote; I composed".
 * Null when the first sense does not start with "to " (not a verb meaning).
 */
export function verbFormEnglish(slot: FormSlot, meaning: string): string | null {
  const senses = splitSenses(meaning);
  if (!/^to /i.test(senses[0]?.text ?? '')) return null;
  const cell = cellOf(slot);
  const parts = senses
    .map((sense) => ({ phrase: sense.text.replace(/^to(?: |$)/i, ''), separator: sense.separator }))
    .filter((sense) => sense.phrase !== '');
  return parts
    .map((part, index) => `${inflect(cell, part.phrase)}${index < parts.length - 1 ? `${part.separator} ` : ''}`)
    .join('');
}
