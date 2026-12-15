// Regular three-letter roots in the seven binyanim (the regular templates).
// Pure functions. Weak and guttural roots are built elsewhere; this module only builds the strong template.

import type { Binyan } from '../types';
import { joinEnding, spellCells, renderCells, type Cell, type Vowel } from './letters';
import type { Conjugation, FactName, FormSlot, RuleId, VerbFacts, VerbForm } from './types';

/** The ending kinds `addEnding` knows: -i, -u, -ah, -im, -ot, -et. */
export type Ending = 'i' | 'u' | 'ah' | 'im' | 'ot' | 'et';
/** The stem shapes of a form: no ending, before a vowel ending, or closed before a consonant ending. */
export type Stem = 'base' | 'vow' | 'closed';

const SIBILANT_SWAP = ['ס', 'ש'];
const CHANGING_SWAP: Readonly<Record<string, string>> = { 'צ': 'ט', 'ז': 'ד' };
const ASSIMILATING = ['ד', 'ט', 'ת'];

/** Future persons in slot order: person suffix of the slot id and the prefix letter. */
export const FUTURE_PERSONS = [
  ['1s', 'א'],
  ['2ms', 'ת'],
  ['2fs', 'ת'],
  ['3ms', 'י'],
  ['3fs', 'ת'],
  ['1p', 'נ'],
  ['2mp', 'ת'],
  ['3mp', 'י'],
  ['2fp', 'ת'],
  ['3fp', 'ת'],
] as const;

/** Prefix vowel of a future form: [everyone but 1s, first person singular]. */
export const FUTURE_PREFIX: Readonly<Record<Binyan, readonly [Vowel, Vowel]>> = {
  paal: ['hiriq', 'segol'],
  nifal: ['hiriq', 'segol'],
  piel: ['shva', 'hatafPatah'],
  pual: ['shva', 'hatafPatah'],
  hifil: ['patah', 'patah'],
  hufal: ['kubbutz', 'kubbutz'],
  hitpael: ['hiriq', 'segol'],
};

/** Prefix cell of a present form per binyan (null for pa'al). The cells are shared: copy them before changing them or placing them in a word directly. */
export const PRESENT_PREFIX: Readonly<Record<Binyan, Cell | null>> = {
  paal: null,
  nifal: { letter: 'נ', vowel: 'hiriq' },
  piel: { letter: 'מ', vowel: 'shva' },
  pual: { letter: 'מ', vowel: 'shva' },
  hifil: { letter: 'מ', vowel: 'patah' },
  hufal: { letter: 'מ', vowel: 'kubbutz' },
  hitpael: { letter: 'מ', vowel: 'hiriq' },
};

const ENDING_VOWEL: Readonly<Record<Ending, Vowel>> = {
  i: 'hiriq',
  u: 'kubbutz',
  ah: 'qamatz',
  im: 'hiriq',
  ot: 'holam',
  et: 'segol',
};
const ENDING_TAIL: Readonly<Record<Ending, readonly string[]>> = {
  i: ['י'],
  u: [],
  ah: ['ה'],
  im: ['י', 'מ'],
  ot: ['ת'],
  et: ['ת'],
};

/** The tools for building the cells of one root. */
export interface RootCells {
  /** Cell for root letter `i` (0-based) with its dot. */
  r: (i: number, vowel?: Vowel, extra?: Partial<Cell>) => Cell;
  letters: string[];
}

/** Takes facts, returns the root-letter cell maker (with shin or sin dots). */
export function makeRoot(facts: VerbFacts): RootCells {
  const letters = Array.from(facts.root);
  const sin = facts.sin ?? [];
  const r = (i: number, vowel?: Vowel, extra: Partial<Cell> = {}): Cell => {
    const letter = letters[i] as string;
    const cell: Cell = { letter, ...extra };
    if (vowel) cell.vowel = vowel;
    if (letter === 'ש') cell.dot = sin.includes(i) ? 'sin' : 'shin';
    return cell;
  };
  return { r, letters };
}

/** Takes a letter, optional vowel and extra cell fields; returns a cell. */
export const lc = (letter: string, vowel?: Vowel, extra: Partial<Cell> = {}): Cell => {
  const cell: Cell = { letter, ...extra };
  if (vowel) cell.vowel = vowel;
  return cell;
};

/** Takes cells and an ending kind; gives the last cell the vowel of an ending and appends the letters of the ending. After a shva the last letter is marked soft (כִּתְבִי); set soft to false on it when no vowel was lost (יִבְכּוּ). */
export function addEnding(cells: Cell[], ending: Ending): Cell[] {
  const out = cells.map((c) => ({ ...c }));
  const final = out[out.length - 1] as Cell;
  if (out[out.length - 2]?.vowel === 'shva') final.soft = true;
  final.vowel = ENDING_VOWEL[ending];
  if (ending === 'et') {
    // Feminine present: the middle vowel is already a segol; the last letter takes a segol and a ת follows.
    final.vowel = 'segol';
  }
  return [...out, ...ENDING_TAIL[ending].map((l) => lc(l))];
}

/** The feminine-plural formal ending -נָה as cells. The cells are shared: copy them before changing them or placing them in a word directly. */
export const NA: Cell[] = [lc('נ', 'qamatz'), lc('ה')];

/** Takes the root cells; returns the hitpa'el head (ת swapped, changed or merged with the first letter) and the swap rule id, if any. */
export function hitpaelHead(rc: RootCells): { cells: Cell[]; rule?: RuleId } {
  const first = rc.letters[0] as string;
  if (SIBILANT_SWAP.includes(first)) {
    return { cells: [rc.r(0, 'shva'), lc('ת', 'patah')], rule: 'hitpael.swap' };
  }
  const changed = CHANGING_SWAP[first];
  if (changed) return { cells: [rc.r(0, 'shva'), lc(changed, 'patah')], rule: 'hitpael.swap_change' };
  if (ASSIMILATING.includes(first)) return { cells: [rc.r(0, 'patah', { dagesh: true })], rule: 'hitpael.merged' };
  return { cells: [lc('ת', 'shva'), rc.r(0, 'patah')] };
}

/** Cells of a form with the rule id that shaped them before spelling, if any. */
export interface Built {
  cells: Cell[];
  rule?: RuleId;
  /** More rules that shaped the form, most specific first (a root can be weak in two places). */
  rules?: readonly RuleId[];
}

function pastStem(b: Binyan, rc: RootCells, stem: Stem, pl2 = false): Built {
  const { r } = rc;
  const closed = stem === 'closed';
  const vow = stem === 'vow';
  const r3 = r(2, closed || vow ? (closed ? 'shva' : undefined) : undefined);
  switch (b) {
    case 'paal':
      return {
        cells: vow
          ? [r(0, 'qamatz'), r(1, 'shva'), r3]
          : [r(0, closed && pl2 ? 'shva' : 'qamatz'), r(1, 'patah'), r3],
      };
    case 'nifal':
      return {
        cells: vow
          ? [lc('נ', 'hiriq'), r(0, 'shva'), r(1, 'shva'), r3]
          : [lc('נ', 'hiriq'), r(0, 'shva'), r(1, 'patah'), r3],
      };
    case 'piel':
      return {
        cells: vow
          ? [r(0, 'hiriq'), r(1, 'shva', { dagesh: true }), r3]
          : [r(0, 'hiriq'), r(1, closed ? 'patah' : 'tsere', { dagesh: true }), r3],
      };
    case 'pual':
      return {
        cells: vow
          ? [r(0, 'kubbutz'), r(1, 'shva', { dagesh: true }), r3]
          : [r(0, 'kubbutz'), r(1, 'patah', { dagesh: true }), r3],
      };
    case 'hifil':
      return {
        cells: vow
          ? [lc('ה', 'hiriq'), r(0, 'shva'), r(1, 'hiriq'), lc('י'), r3]
          : closed
            ? [lc('ה', 'hiriq'), r(0, 'shva'), r(1, 'patah'), r3]
            : [lc('ה', 'hiriq'), r(0, 'shva'), r(1, 'hiriq'), lc('י'), r3],
      };
    case 'hufal':
      return {
        cells: vow
          ? [lc('ה', 'kubbutz'), r(0, 'shva'), r(1, 'shva'), r3]
          : [lc('ה', 'kubbutz'), r(0, 'shva'), r(1, 'patah'), r3],
      };
    case 'hitpael': {
      const head = hitpaelHead(rc);
      const mid = vow
        ? r(1, 'shva', { dagesh: true })
        : r(1, closed ? 'patah' : 'tsere', { dagesh: true });
      return { cells: [lc('ה', 'hiriq'), ...head.cells, mid, r3], ...(head.rule ? { rule: head.rule } : {}) };
    }
  }
}

function futureStem(b: Binyan, rc: RootCells, stem: Stem, fv: Vowel): Built {
  const { r } = rc;
  const closed = stem === 'closed';
  const vow = stem === 'vow';
  const r3 = r(2, closed ? 'shva' : undefined);
  switch (b) {
    case 'paal':
      return { cells: [r(0, 'shva'), r(1, vow ? 'shva' : fv), r3] };
    case 'nifal':
      return { cells: [r(0, 'qamatz', { dagesh: true }), r(1, vow ? 'shva' : closed ? 'patah' : 'tsere'), r3] };
    case 'piel':
      return { cells: [r(0, 'patah'), r(1, vow ? 'shva' : 'tsere', { dagesh: true }), r3] };
    case 'pual':
      return { cells: [r(0, 'kubbutz'), r(1, vow ? 'shva' : 'patah', { dagesh: true }), r3] };
    case 'hifil':
      return {
        cells: closed
          ? [r(0, 'shva'), r(1, 'tsere'), r3]
          : [r(0, 'shva'), r(1, 'hiriq'), lc('י'), r3],
      };
    case 'hufal':
      return { cells: [r(0, 'shva'), r(1, vow ? 'shva' : 'patah'), r3] };
    case 'hitpael': {
      const head = hitpaelHead(rc);
      return {
        cells: [...head.cells, r(1, vow ? 'shva' : 'tsere', { dagesh: true }), r3],
        ...(head.rule ? { rule: head.rule } : {}),
      };
    }
  }
}

function imperativeStem(b: Binyan, rc: RootCells, stem: Stem, fv: Vowel): Built {
  const { r } = rc;
  const closed = stem === 'closed';
  const vow = stem === 'vow';
  const r3 = r(2, closed ? 'shva' : undefined);
  switch (b) {
    case 'paal':
      return {
        cells: vow ? [r(0, 'hiriq'), r(1, 'shva'), r3] : [r(0, 'shva'), r(1, fv), r3],
      };
    case 'nifal':
      return {
        cells: [
          lc('ה', 'hiriq'),
          r(0, 'qamatz', { dagesh: true }),
          r(1, vow ? 'shva' : closed ? 'patah' : 'tsere'),
          r3,
        ],
      };
    case 'piel':
      return { cells: [r(0, 'patah'), r(1, vow ? 'shva' : 'tsere', { dagesh: true }), r3] };
    case 'hifil':
      return {
        cells: vow
          ? [lc('ה', 'patah'), r(0, 'shva'), r(1, 'hiriq'), lc('י'), r3]
          : [lc('ה', 'patah'), r(0, 'shva'), r(1, 'tsere'), r3],
      };
    case 'hitpael': {
      const head = hitpaelHead(rc);
      return {
        cells: [lc('ה', 'hiriq'), ...head.cells, r(1, vow ? 'shva' : 'tsere', { dagesh: true }), r3],
        ...(head.rule ? { rule: head.rule } : {}),
      };
    }
    default:
      return { cells: [] };
  }
}

function infinitiveCells(b: Binyan, rc: RootCells, iv: Vowel): Built | null {
  const { r } = rc;
  switch (b) {
    case 'paal':
      return { cells: [lc('ל', 'hiriq'), r(0, 'shva'), r(1, iv), r(2)] };
    case 'nifal':
      return { cells: [lc('ל', 'shva'), lc('ה', 'hiriq'), r(0, 'qamatz', { dagesh: true }), r(1, 'tsere'), r(2)] };
    case 'piel':
      return { cells: [lc('ל', 'shva'), r(0, 'patah'), r(1, 'tsere', { dagesh: true }), r(2)] };
    case 'hifil':
      return { cells: [lc('ל', 'shva'), lc('ה', 'patah'), r(0, 'shva'), r(1, 'hiriq'), lc('י'), r(2)] };
    case 'hitpael': {
      const head = hitpaelHead(rc);
      return {
        cells: [lc('ל', 'shva'), lc('ה', 'hiriq'), ...head.cells, r(1, 'tsere', { dagesh: true }), r(2)],
        ...(head.rule ? { rule: head.rule } : {}),
      };
    }
    default:
      return null;
  }
}

/** The root part of a present form for one of the four present slots. */
function presentCells(
  b: Binyan,
  rc: RootCells,
  slot: 'ms' | 'fs' | 'mp' | 'fp',
  presentType: 'active' | 'stativeE' | 'stativeO',
): Built {
  const { r } = rc;
  const prefix = PRESENT_PREFIX[b];
  const ending: Ending | null = slot === 'ms' ? null : slot === 'fs' ? 'et' : slot === 'mp' ? 'im' : 'ot';
  const pre = prefix ? [{ ...prefix }] : [];

  let mid: Cell[];
  let rule: RuleId | undefined;
  let r3Ending: Ending | null = ending;
  switch (b) {
    case 'paal': {
      if (presentType === 'active') {
        mid = [r(0, 'holam'), r(1, slot === 'ms' ? 'tsere' : slot === 'fs' ? 'segol' : 'shva')];
      } else {
        const v: Vowel = presentType === 'stativeE' ? 'tsere' : 'holam';
        mid = slot === 'ms' ? [r(0, 'qamatz'), r(1, v)] : [r(0, 'shva'), r(1, v)];
        if (slot === 'fs') r3Ending = 'ah';
      }
      break;
    }
    case 'nifal':
      mid = [r(0, 'shva'), r(1, slot === 'fs' ? 'segol' : 'qamatz')];
      break;
    case 'piel':
      mid = [r(0, 'patah'), r(1, slot === 'ms' ? 'tsere' : slot === 'fs' ? 'segol' : 'shva', { dagesh: true })];
      break;
    case 'pual':
      mid = [r(0, 'kubbutz'), r(1, slot === 'fs' ? 'segol' : 'qamatz', { dagesh: true })];
      break;
    case 'hifil':
      mid = [r(0, 'shva'), r(1, 'hiriq'), lc('י')];
      if (slot === 'fs') r3Ending = 'ah';
      break;
    case 'hufal':
      mid = [r(0, 'shva'), r(1, slot === 'fs' ? 'segol' : 'qamatz')];
      break;
    case 'hitpael': {
      const head = hitpaelHead(rc);
      rule = head.rule;
      mid = [...head.cells, r(1, slot === 'ms' ? 'tsere' : slot === 'fs' ? 'segol' : 'shva', { dagesh: true })];
      break;
    }
  }
  const cells = [...pre, ...mid, r(2)];
  const done = r3Ending ? addEnding(cells, r3Ending) : cells;
  return { cells: done, ...(rule ? { rule } : {}) };
}

const SLOT_GROUPS = {
  past: [
    ['past1s', 'closed'],
    ['past2ms', 'closed'],
    ['past2fs', 'closed'],
    ['past1p', 'closed'],
    ['past2mp', 'closed'],
    ['past2fp', 'closed'],
    ['past3ms', 'base'],
    ['past3fs', 'vow'],
    ['past3p', 'vow'],
  ],
} as const;

/** Past endings as cells per slot; used with `joinEnding` on a closed stem. The cells are shared: copy them before changing them or placing them in a word directly. */
export const PAST_TAILS: Readonly<Record<string, readonly Cell[]>> = {
  past1s: [lc('ת', 'hiriq'), lc('י')],
  past2ms: [lc('ת', 'qamatz')],
  past2fs: [lc('ת', 'shva')],
  past1p: [lc('נ', 'kubbutz')],
  past2mp: [lc('ת', 'segol'), lc('מ')],
  past2fp: [lc('ת', 'segol'), lc('נ')],
};

function pastForms(b: Binyan, rc: RootCells): Partial<Record<FormSlot, Built>> {
  const out: Partial<Record<FormSlot, Built>> = {};
  const tails = PAST_TAILS;
  for (const [slot, kind] of SLOT_GROUPS.past) {
    if (kind === 'closed') {
      const pl2 = slot === 'past2mp' || slot === 'past2fp';
      const s = pastStem(b, rc, 'closed', pl2);
      out[slot] = { cells: joinEnding(s.cells, tails[slot] as readonly Cell[]), ...(s.rule ? { rule: s.rule } : {}) };
    } else if (kind === 'base') {
      out[slot] = pastStem(b, rc, 'base');
    } else {
      const s = pastStem(b, rc, 'vow');
      out[slot] = { cells: addEnding(s.cells, slot === 'past3fs' ? 'ah' : 'u'), ...(s.rule ? { rule: s.rule } : {}) };
    }
  }
  return out;
}

/** Ending kind of each future person (null: none, 'na': formal feminine plural). */
export const FUTURE_ENDING: Readonly<Record<string, Ending | 'na' | null>> = {
  '1s': null,
  '2ms': null,
  '2fs': 'i',
  '3ms': null,
  '3fs': null,
  '1p': null,
  '2mp': 'u',
  '3mp': 'u',
  '2fp': 'na',
  '3fp': 'na',
};

/** Takes a stem builder and an ending kind; returns the built cells with the ending joined. */
export function withShape(stem: (s: Stem) => Built, ending: Ending | 'na' | null): Built {
  if (ending === 'na') {
    const s = stem('closed');
    return { ...s, cells: joinEnding(s.cells, NA) };
  }
  if (ending) {
    const s = stem('vow');
    return { ...s, cells: addEnding(s.cells, ending) };
  }
  return stem('base');
}

/** Takes slot, facts, built form and spelling rules; returns the rule ids that explain a slot, most specific first; `strong.template` only when nothing else applies. */
export function rulesFor(slot: FormSlot, facts: VerbFacts, built: Built, spelled: RuleId[]): [RuleId, ...RuleId[]] {
  const rules: RuleId[] = [];
  const add = (r: RuleId | undefined) => {
    if (r && !rules.includes(r)) rules.push(r);
  };
  const isFuture = slot.startsWith('future');
  const isImperative = slot.startsWith('imperative');
  if (facts.binyan === 'paal') {
    if ((isFuture || isImperative) && facts.futureVowel === 'a') add('paal.future.a');
    if (slot.startsWith('present') && facts.presentType && facts.presentType !== 'active') {
      add('paal.present.stative');
    }
  }
  add(built.rule);
  for (const r of built.rules ?? []) add(r);
  if (slot === 'future2fp' || slot === 'future3fp' || slot === 'imperativeFp') add('fem_pl.formal');
  if (facts.binyan === 'paal' && (slot === 'past2mp' || slot === 'past2fp')) add('past2pl.stress');
  for (const r of spelled) add(r);
  if (isFuture) add('future.prefix');
  if (slot.startsWith('past') && slot !== 'past3ms') add('past.ending');
  const [first, ...rest] = rules;
  return first ? [first, ...rest] : ['strong.template'];
}

/** Takes binyan, prefix letter and whether it is 1s; returns the future prefix cell. */
export function futurePrefix(b: Binyan, letter: string, first: boolean): Cell {
  const [other, one] = FUTURE_PREFIX[b];
  return lc(letter, first ? one : other);
}

/** Takes slot, facts and built cells with base rules; spells and renders them and returns the `VerbForm`. */
export function makeForm(slot: FormSlot, facts: VerbFacts, item: Built): VerbForm {
  const spelled = spellCells(item.cells);
  return { hebrew: renderCells(spelled.cells), rules: rulesFor(slot, facts, item, spelled.rules) };
}

/**
 * Builds every form of a regular three-letter root in one binyan. The root must have no guttural and no
 * weak letter; other roots are handled by their own builders. Pu'al and huf'al have no infinitive and no
 * imperative. Throws a RangeError when the root does not have three letters.
 */
export function buildStrong(facts: VerbFacts): Conjugation {
  if (Array.from(facts.root).length !== 3) throw new RangeError('buildStrong needs a three-letter root');
  const b = facts.binyan;
  const filled: VerbFacts = { ...facts, sin: facts.sin ?? [] };
  const guessed: FactName[] = [];
  if (b === 'paal') {
    filled.futureVowel = facts.futureVowel ?? 'o';
    filled.infinitiveVowel = facts.infinitiveVowel ?? 'o';
    filled.presentType = facts.presentType ?? 'active';
    filled.infinitive = facts.infinitive ?? 'regular';
    if (facts.futureVowel === undefined) guessed.push('futureVowel');
    if (facts.infinitiveVowel === undefined) guessed.push('infinitiveVowel');
    if (facts.presentType === undefined) guessed.push('presentType');
  }
  if (facts.sin === undefined && facts.root.includes('ש')) guessed.push('sin');

  const rc = makeRoot(filled);
  const fvName = filled.futureVowel ?? 'o';
  const fv: Vowel = fvName === 'o' ? 'holam' : fvName === 'a' ? 'patah' : 'tsere';
  const iv: Vowel = filled.infinitiveVowel === 'a' ? 'patah' : 'holam';
  const presentType = filled.presentType ?? 'active';

  const built: Partial<Record<FormSlot, Built>> = {};

  const inf = infinitiveCells(b, rc, iv);
  if (inf) built.infinitive = inf;

  for (const [suffix, slot] of [
    ['ms', 'presentMs'],
    ['fs', 'presentFs'],
    ['mp', 'presentMp'],
    ['fp', 'presentFp'],
  ] as const) {
    built[slot] = presentCells(b, rc, suffix, presentType);
  }

  Object.assign(built, pastForms(b, rc));

  for (const [person, letter] of FUTURE_PERSONS) {
    const slot = `future${person}` as FormSlot;
    const s = withShape((st) => futureStem(b, rc, st, fv), FUTURE_ENDING[person] ?? null);
    built[slot] = { cells: [futurePrefix(b, letter, person === '1s'), ...s.cells], ...(s.rule ? { rule: s.rule } : {}) };
  }

  if (b !== 'pual' && b !== 'hufal') {
    built.imperativeMs = withShape((st) => imperativeStem(b, rc, st, fv), null);
    built.imperativeFs = withShape((st) => imperativeStem(b, rc, st, fv), 'i');
    built.imperativeP = withShape((st) => imperativeStem(b, rc, st, fv), 'u');
    built.imperativeFp = withShape((st) => imperativeStem(b, rc, st, fv), 'na');
  }

  const forms: Partial<Record<FormSlot, VerbForm>> = {};
  for (const slot of Object.keys(built) as FormSlot[]) {
    forms[slot] = makeForm(slot, filled, built[slot] as Built);
  }
  return { facts: filled, forms, guessed };
}
