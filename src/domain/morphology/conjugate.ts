// The entry point of the verb engine: a root and a binyan in, a full table (or a reason) out.

import { normalizeFinals, stripNiqqud } from '../hebrew';
import { BINYANIM, parseRoot } from '../roots';
import type { Binyan } from '../types';
import { irregularBinyan, irregularForms, storedForms } from './irregular';
import { builtInSin, defaultFacts } from './rootClass';
import type { ConjugateResult, FactName, FormSlot, RuleId, VerbFacts } from './types';
import { findVerbFacts } from './verbFacts';
import { buildForms, relevantFacts } from './weak';

const BINYAN_IDS: readonly string[] = BINYANIM.map((b) => b.id);
const TAKES_FOUR: readonly Binyan[] = ['piel', 'pual', 'hitpael'];

/** Copies the facts that are set (an explicit `undefined` does not override anything). */
function definedOnly<T extends object>(input: T | undefined): Partial<T> {
  const out: Partial<T> = {};
  if (!input) return out;
  for (const key of Object.keys(input) as (keyof T)[]) {
    if (input[key] !== undefined) out[key] = input[key];
  }
  return out;
}

/** The notes that explain an "a" in the future or the command; a form without that "a" does not get them. */
const A_NOTES: readonly RuleId[] = ['paal.future.a', 'paal.future.guttural_a'];

/** True when every root letter is in the form, in order (the ending ־נָה is not part of the stem). */
function keepsRootLetters(hebrew: string, root: string): boolean {
  const letters = Array.from(normalizeFinals(stripNiqqud(hebrew)));
  let at = 0;
  for (const c of Array.from(root)) {
    at = letters.indexOf(c, at) + 1;
    if (at === 0) return false;
  }
  return true;
}

/** Takes the built forms; drops the notes about the "a" from a form with no "a" in its stem, and gives a form left without a note a true one. */
function dropMisfitNotes(forms: ReturnType<typeof buildForms>, root: string): ReturnType<typeof buildForms> {
  const out: ReturnType<typeof buildForms> = {};
  for (const [slot, f] of Object.entries(forms) as [FormSlot, NonNullable<ReturnType<typeof buildForms>[FormSlot]>][]) {
    const hasA = /[\u05B2\u05B7\u05B8]/.test(f.hebrew.replace(/נָה$/, ''));
    if (hasA || !f.rules.some((r) => A_NOTES.includes(r))) {
      out[slot] = f;
      continue;
    }
    const [first, ...rest] = f.rules.filter((r) => !A_NOTES.includes(r));
    const fallback: RuleId = keepsRootLetters(f.hebrew, root) ? 'strong.template' : 'future.prefix';
    out[slot] = { ...f, rules: [first ?? fallback, ...rest] };
  }
  return out;
}

/** The other values of each fact that can be guessed. */
const ALTERNATIVES: Readonly<Record<string, readonly unknown[]>> = {
  futureVowel: ['o', 'a', 'e'],
  infinitive: ['regular', 'merged', 'short'],
  infinitiveVowel: ['o', 'a'],
  presentType: ['active', 'stativeE', 'stativeO'],
  firstLetter: ['drops', 'stays', 'merges'],
  firstGuttural: ['open', 'closed'],
  middleVowel: ['u', 'i', 'o'],
  intensive: ['doubled', 'polel', 'vav'],
  lengthens: [false, true],
};

function formsKey(forms: Partial<Record<string, { hebrew: string }>>): string {
  return Object.entries(forms)
    .map(([slot, f]) => `${slot}=${f?.hebrew ?? ''}`)
    .join('|');
}

/** True when another value of the fact changes at least one form (`sin`: the other dot of every ש). */
function changesAForm(facts: VerbFacts, name: FactName, baseKey: string): boolean {
  const current = (facts as unknown as Record<string, unknown>)[name];
  let variants: Partial<VerbFacts>[];
  if (name === 'sin') {
    const shin = Array.from(facts.root).flatMap((c, i) => (c === 'ש' ? [i] : []));
    variants = [{ sin: (facts.sin ?? []).length > 0 ? [] : shin }];
  } else {
    variants = (ALTERNATIVES[name] ?? []).filter((v) => v !== current).map((v) => ({ [name]: v }) as Partial<VerbFacts>);
  }
  for (const v of variants) {
    try {
      if (formsKey(buildForms({ ...facts, ...v })) !== baseKey) return true;
    } catch {
      // A value the engine cannot build changes nothing we can show.
    }
  }
  return false;
}

/**
 * Conjugates a root in a binyan. Facts come from `given`, then the built-in verb of the same root and
 * binyan, then `defaultFacts`. Never throws: a bad root gives `bad-root`, a root with no pattern in
 * the binyan (four letters outside pi'el, pu'al and hitpa'el) gives `no-pattern`.
 */
export function conjugate(root: string, binyan: Binyan, given?: Partial<VerbFacts>): ConjugateResult {
  try {
    const bare = parseRoot(root);
    if (bare === null) return { ok: false, reason: 'bad-root' };
    if (!BINYAN_IDS.includes(binyan)) return { ok: false, reason: 'no-pattern' };
    if (Array.from(bare).length === 4 && !TAKES_FOUR.includes(binyan)) return { ok: false, reason: 'no-pattern' };

    const defaults = defaultFacts(bare, binyan);
    const builtIn = findVerbFacts(bare, binyan);
    const givenFacts = definedOnly(given);
    const facts: VerbFacts = { ...defaults, ...definedOnly(builtIn), ...givenFacts, root: bare, binyan };
    if (facts.sin === undefined) facts.sin = [];

    if (facts.irregular && irregularBinyan(facts.irregular) === binyan) {
      return { ok: true, conjugation: { facts, forms: irregularForms(facts.irregular), guessed: [] } };
    }
    const built = buildForms(facts);
    const forms = { ...dropMisfitNotes(built, bare), ...storedForms(bare, binyan) };
    const guessed: FactName[] = [];
    if (!builtIn) {
      const baseKey = formsKey(built);
      for (const name of relevantFacts(facts)) {
        const known = name === 'sin' ? givenFacts.sin !== undefined || builtInSin(bare) !== undefined : givenFacts[name] !== undefined;
        if (!known && !guessed.includes(name) && changesAForm(facts, name, baseKey)) guessed.push(name);
      }
    }
    return { ok: true, conjugation: { facts, forms, guessed } };
  } catch {
    return { ok: false, reason: 'no-pattern' };
  }
}
