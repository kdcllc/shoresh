// Weak, guttural, hollow, doubled and four-letter roots in the seven binyanim.
// Pure functions. A regular template (the regular shapes) is built from tagged cells;
// each root class then changes the cells in its own small function, in the order first letter, middle
// letter, last letter. Roots that need their own template (last ה, hollow, polel, doubled hif'il and
// huf'al, four letters) have their own builders. The spelling pass in letters.ts finishes every form.

import type { Binyan } from '../types';
import { joinEnding, type Cell, type Vowel } from './letters';
import { classify, isHollow, SILENT_ALEF_ROOTS, TSERE_PAST_ROOTS } from './rootClass';
import {
  FUTURE_ENDING,
  FUTURE_PERSONS,
  PAST_TAILS,
  PRESENT_PREFIX,
  NA,
  addEnding,
  futurePrefix,
  hitpaelHead,
  lc,
  makeForm,
  makeRoot,
  withShape,
  type Built,
  type Ending,
  type RootCells,
  type Stem,
} from './strong';
import { FORMAL_SLOTS, type FactName, type FormSlot, type RuleId, type VerbFacts, type VerbForm } from './types';

type RCell = Cell & { ri?: number };
type Tense = 'infinitive' | 'present' | 'past' | 'future' | 'imperative';

/** One slot of a table: what the form is and how its stem is shaped. */
interface Spec {
  slot: FormSlot;
  tense: Tense;
  shape: Stem;
  ending: Ending | 'na' | null;
  /** Person or present kind: `ms`, `fs`, `mp`, `fp`, `1s`, `2ms` and so on. */
  kind: string;
  /** Prefix letter of a future form. */
  letter: string;
  first: boolean;
  /** Second-person plural of the past, which loses its first vowel in pa'al. */
  pl2: boolean;
}

/** The facts and tools one conjugation needs. */
interface Ctx {
  facts: VerbFacts;
  b: Binyan;
  L: string[];
  rc: RootCells;
  fvName: 'o' | 'a' | 'e';
  fv: Vowel;
  iv: Vowel;
  presentType: 'active' | 'stativeE' | 'stativeO';
  alefGroup: boolean;
}

const GUTT = 'אהחע';
const GUTT_R = 'אהחער';
const LENGTHEN: Readonly<Partial<Record<Vowel, Vowel>>> = { patah: 'qamatz', hiriq: 'tsere', kubbutz: 'holam' };
const PAST_KINDS: readonly (readonly [FormSlot, Stem, Ending | null])[] = [
  ['past1s', 'closed', null],
  ['past2ms', 'closed', null],
  ['past2fs', 'closed', null],
  ['past1p', 'closed', null],
  ['past2mp', 'closed', null],
  ['past2fp', 'closed', null],
  ['past3ms', 'base', null],
  ['past3fs', 'vow', 'ah'],
  ['past3p', 'vow', 'u'],
];

function makeCtx(facts: VerbFacts): Ctx {
  const fvName = facts.futureVowel ?? 'o';
  return {
    facts,
    b: facts.binyan,
    L: Array.from(facts.root),
    rc: makeRoot(facts),
    fvName,
    fv: fvName === 'o' ? 'holam' : fvName === 'a' ? 'patah' : 'tsere',
    iv: facts.infinitiveVowel === 'a' ? 'patah' : 'holam',
    presentType: facts.presentType ?? 'active',
    alefGroup: SILENT_ALEF_ROOTS.includes(facts.root),
  };
}

/** The Spec of every slot a binyan has. */
function specsFor(b: Binyan): Spec[] {
  const out: Spec[] = [];
  const add = (s: Partial<Spec> & Pick<Spec, 'slot' | 'tense' | 'shape' | 'kind'>) =>
    out.push({ ending: null, letter: '', first: false, pl2: false, ...s });
  if (b !== 'pual' && b !== 'hufal') add({ slot: 'infinitive', tense: 'infinitive', shape: 'base', kind: 'inf' });
  add({ slot: 'presentMs', tense: 'present', shape: 'base', kind: 'ms' });
  add({ slot: 'presentFs', tense: 'present', shape: 'vow', kind: 'fs', ending: 'et' });
  add({ slot: 'presentMp', tense: 'present', shape: 'vow', kind: 'mp', ending: 'im' });
  add({ slot: 'presentFp', tense: 'present', shape: 'vow', kind: 'fp', ending: 'ot' });
  for (const [slot, shape, ending] of PAST_KINDS) {
    add({ slot, tense: 'past', shape, kind: slot.slice(4), ending, pl2: slot === 'past2mp' || slot === 'past2fp' });
  }
  for (const [person, letter] of FUTURE_PERSONS) {
    const ending = FUTURE_ENDING[person] ?? null;
    add({
      slot: `future${person}` as FormSlot,
      tense: 'future',
      shape: ending === 'na' ? 'closed' : ending ? 'vow' : 'base',
      kind: person,
      letter,
      ending,
      first: person === '1s',
    });
  }
  if (b !== 'pual' && b !== 'hufal') {
    add({ slot: 'imperativeMs', tense: 'imperative', shape: 'base', kind: 'ms' });
    add({ slot: 'imperativeFs', tense: 'imperative', shape: 'vow', kind: 'fs', ending: 'i' });
    add({ slot: 'imperativeP', tense: 'imperative', shape: 'vow', kind: 'p', ending: 'u' });
    add({ slot: 'imperativeFp', tense: 'imperative', shape: 'closed', kind: 'fp', ending: 'na' });
  }
  return out;
}

/** Cells of root letter `i`; a consonant ו with its own holam or kubbutz is two cells. */
function mk(x: Ctx, i: number, vowel?: Vowel, extra: Partial<Cell> = {}): RCell[] {
  const base: RCell = { ...x.rc.r(i, vowel, extra), ri: i };
  if (base.letter === 'ו' && (vowel === 'holam' || vowel === 'kubbutz')) {
    const { vowel: _dropped, ...consonant } = base;
    void _dropped;
    return [consonant, vowel === 'holam' ? { letter: 'ו', vowel: 'holam' } : { letter: 'ו', dagesh: true }];
  }
  return [base];
}

/** The hitpa'el head (ת and first letter), with the first letter tagged. */
function headCells(x: Ctx): { cells: RCell[]; rule?: RuleId } {
  const h = hitpaelHead(x.rc);
  const k = h.cells.length === 1 || h.rule ? 0 : 1;
  return {
    cells: h.cells.map((c, i): RCell => (i === k ? { ...c, ri: 0 } : { ...c })),
    ...(h.rule ? { rule: h.rule } : {}),
  };
}

const at = (cells: readonly RCell[], i: number): number => cells.findIndex((c) => c.ri === i);
const cp = (cells: readonly Cell[]): RCell[] => cells.map((c) => ({ ...c }));

// ---------------------------------------------------------------- regular templates

function pastStem(x: Ctx, st: Stem, pl2: boolean): Built {
  const m = (i: number, v?: Vowel, e?: Partial<Cell>) => mk(x, i, v, e);
  const closed = st === 'closed';
  const vow = st === 'vow';
  const r3 = m(2, closed ? 'shva' : undefined);
  switch (x.b) {
    case 'paal':
      return { cells: vow ? [...m(0, 'qamatz'), ...m(1, 'shva'), ...r3] : [...m(0, closed && pl2 ? 'shva' : 'qamatz'), ...m(1, 'patah'), ...r3] };
    case 'nifal':
      return { cells: [lc('נ', 'hiriq'), ...m(0, 'shva'), ...m(1, vow ? 'shva' : 'patah'), ...r3] };
    case 'piel':
      return { cells: [...m(0, 'hiriq'), ...m(1, vow ? 'shva' : closed ? 'patah' : 'tsere', { dagesh: true }), ...r3] };
    case 'pual':
      return { cells: [...m(0, 'kubbutz'), ...m(1, vow ? 'shva' : 'patah', { dagesh: true }), ...r3] };
    case 'hifil':
      return {
        cells: closed
          ? [lc('ה', 'hiriq'), ...m(0, 'shva'), ...m(1, 'patah'), ...r3]
          : [lc('ה', 'hiriq'), ...m(0, 'shva'), ...m(1, 'hiriq'), lc('י'), ...r3],
      };
    case 'hufal':
      return { cells: [lc('ה', 'kubbutz'), ...m(0, 'shva'), ...m(1, vow ? 'shva' : 'patah'), ...r3] };
    case 'hitpael': {
      const head = headCells(x);
      const mid = m(1, vow ? 'shva' : closed ? 'patah' : 'tsere', { dagesh: true });
      return { cells: [lc('ה', 'hiriq'), ...head.cells, ...mid, ...r3], ...(head.rule ? { rule: head.rule } : {}) };
    }
  }
}

function futureStem(x: Ctx, st: Stem): Built {
  const m = (i: number, v?: Vowel, e?: Partial<Cell>) => mk(x, i, v, e);
  const closed = st === 'closed';
  const vow = st === 'vow';
  const r3 = m(2, closed ? 'shva' : undefined);
  switch (x.b) {
    case 'paal':
      return { cells: [...m(0, 'shva'), ...m(1, vow ? 'shva' : x.fv), ...r3] };
    case 'nifal':
      return { cells: [...m(0, 'qamatz', { dagesh: true }), ...m(1, vow ? 'shva' : closed ? 'patah' : 'tsere'), ...r3] };
    case 'piel':
      return { cells: [...m(0, 'patah'), ...m(1, vow ? 'shva' : 'tsere', { dagesh: true }), ...r3] };
    case 'pual':
      return { cells: [...m(0, 'kubbutz'), ...m(1, vow ? 'shva' : 'patah', { dagesh: true }), ...r3] };
    case 'hifil':
      return { cells: closed ? [...m(0, 'shva'), ...m(1, 'tsere'), ...r3] : [...m(0, 'shva'), ...m(1, 'hiriq'), lc('י'), ...r3] };
    case 'hufal':
      return { cells: [...m(0, 'shva'), ...m(1, vow ? 'shva' : 'patah'), ...r3] };
    case 'hitpael': {
      const head = headCells(x);
      return { cells: [...head.cells, ...m(1, vow ? 'shva' : 'tsere', { dagesh: true }), ...r3], ...(head.rule ? { rule: head.rule } : {}) };
    }
  }
}

function imperativeStem(x: Ctx, st: Stem): Built {
  const m = (i: number, v?: Vowel, e?: Partial<Cell>) => mk(x, i, v, e);
  const closed = st === 'closed';
  const vow = st === 'vow';
  const r3 = m(2, closed ? 'shva' : undefined);
  switch (x.b) {
    case 'paal':
      return { cells: vow ? [...m(0, 'hiriq'), ...m(1, 'shva'), ...r3] : [...m(0, 'shva'), ...m(1, x.fv), ...r3] };
    case 'nifal':
      return { cells: [lc('ה', 'hiriq'), ...m(0, 'qamatz', { dagesh: true }), ...m(1, vow ? 'shva' : closed ? 'patah' : 'tsere'), ...r3] };
    case 'piel':
      return { cells: [...m(0, 'patah'), ...m(1, vow ? 'shva' : 'tsere', { dagesh: true }), ...r3] };
    case 'hifil':
      return {
        cells: vow
          ? [lc('ה', 'patah'), ...m(0, 'shva'), ...m(1, 'hiriq'), lc('י'), ...r3]
          : [lc('ה', 'patah'), ...m(0, 'shva'), ...m(1, 'tsere'), ...r3],
      };
    case 'hitpael': {
      const head = headCells(x);
      return { cells: [lc('ה', 'hiriq'), ...head.cells, ...m(1, vow ? 'shva' : 'tsere', { dagesh: true }), ...r3], ...(head.rule ? { rule: head.rule } : {}) };
    }
    default:
      return { cells: [] };
  }
}

function infinitiveCells(x: Ctx): Built {
  const m = (i: number, v?: Vowel, e?: Partial<Cell>) => mk(x, i, v, e);
  switch (x.b) {
    case 'paal': {
      if (x.facts.infinitive === 'short' && 'ני'.includes(x.L[0] as string)) {
        const last = x.L[2] as string;
        const v: Vowel = last === 'א' ? 'tsere' : 'חע'.includes(last) ? 'patah' : 'segol';
        const v3: Vowel | undefined = last === 'א' ? undefined : v;
        return { cells: [lc('ל', 'qamatz'), ...m(1, v), ...m(2, v3), lc('ת')] };
      }
      return { cells: [lc('ל', 'hiriq'), ...m(0, 'shva'), ...m(1, x.iv), ...m(2)] };
    }
    case 'nifal':
      return { cells: [lc('ל', 'shva'), lc('ה', 'hiriq'), ...m(0, 'qamatz', { dagesh: true }), ...m(1, 'tsere'), ...m(2)] };
    case 'piel':
      return { cells: [lc('ל', 'shva'), ...m(0, 'patah'), ...m(1, 'tsere', { dagesh: true }), ...m(2)] };
    case 'hifil':
      return { cells: [lc('ל', 'shva'), lc('ה', 'patah'), ...m(0, 'shva'), ...m(1, 'hiriq'), lc('י'), ...m(2)] };
    case 'hitpael': {
      const head = headCells(x);
      return { cells: [lc('ל', 'shva'), lc('ה', 'hiriq'), ...head.cells, ...m(1, 'tsere', { dagesh: true }), ...m(2)], ...(head.rule ? { rule: head.rule } : {}) };
    }
    default:
      return { cells: [] };
  }
}

function presentCells(x: Ctx, kind: string): Built {
  const m = (i: number, v?: Vowel, e?: Partial<Cell>) => mk(x, i, v, e);
  const prefix = PRESENT_PREFIX[x.b];
  const ending: Ending | null = kind === 'ms' ? null : kind === 'fs' ? 'et' : kind === 'mp' ? 'im' : 'ot';
  const pre: RCell[] = prefix ? [{ ...prefix }] : [];
  let mid: RCell[];
  let rule: RuleId | undefined;
  let r3Ending: Ending | null = ending;
  switch (x.b) {
    case 'paal':
      if (x.presentType === 'active') {
        mid = [...m(0, 'holam'), ...m(1, kind === 'ms' ? 'tsere' : kind === 'fs' ? 'segol' : 'shva')];
      } else {
        const v: Vowel = x.presentType === 'stativeE' ? 'tsere' : 'holam';
        mid = kind === 'ms' ? [...m(0, 'qamatz'), ...m(1, v)] : [...m(0, 'shva'), ...m(1, v)];
        if (kind === 'fs') r3Ending = 'ah';
      }
      break;
    case 'nifal':
      mid = [...m(0, 'shva'), ...m(1, kind === 'fs' ? 'segol' : 'qamatz')];
      break;
    case 'piel':
      mid = [...m(0, 'patah'), ...m(1, kind === 'ms' ? 'tsere' : kind === 'fs' ? 'segol' : 'shva', { dagesh: true })];
      break;
    case 'pual':
      mid = [...m(0, 'kubbutz'), ...m(1, kind === 'fs' ? 'segol' : 'qamatz', { dagesh: true })];
      break;
    case 'hifil':
      mid = [...m(0, 'shva'), ...m(1, 'hiriq'), lc('י')];
      if (kind === 'fs') r3Ending = 'ah';
      break;
    case 'hufal':
      mid = [...m(0, 'shva'), ...m(1, kind === 'fs' ? 'segol' : 'qamatz')];
      break;
    case 'hitpael': {
      const head = headCells(x);
      rule = head.rule;
      mid = [...head.cells, ...m(1, kind === 'ms' ? 'tsere' : kind === 'fs' ? 'segol' : 'shva', { dagesh: true })];
      break;
    }
  }
  const cells = [...pre, ...mid, ...m(2)];
  return { cells: r3Ending ? addEnding(cells, r3Ending) : cells, ...(rule ? { rule } : {}) };
}

function template(x: Ctx, s: Spec): Built {
  switch (s.tense) {
    case 'infinitive':
      return infinitiveCells(x);
    case 'present':
      return presentCells(x, s.kind);
    case 'past': {
      if (s.shape === 'closed') {
        const st = pastStem(x, 'closed', s.pl2);
        return { ...st, cells: joinEnding(st.cells, PAST_TAILS[s.slot] as readonly Cell[]) };
      }
      if (s.shape === 'base') return pastStem(x, 'base', false);
      const st = pastStem(x, 'vow', false);
      return { ...st, cells: addEnding(st.cells, s.ending as Ending) };
    }
    case 'future': {
      const st = withShape((sh) => futureStem(x, sh), s.ending);
      return { ...st, cells: [futurePrefix(x.b, s.letter, s.first), ...st.cells] };
    }
    case 'imperative':
      return withShape((sh) => imperativeStem(x, sh), s.ending);
  }
}

// ---------------------------------------------------------------- class rules (each changes cells in place)

/** Drops the first letter and puts a dagesh in the next one, where the first letter closes a syllable. */
function mergeFirst(cells: RCell[], s: Spec, x: Ctx, notes: RuleId[]): RCell[] {
  const k = at(cells, 0);
  const c1 = cells[k];
  if (!c1) return cells;
  if (x.b === 'paal' && s.tense === 'imperative') {
    if (x.fvName === 'o') return cells;
    cells.splice(k, 1);
    notes.push('nun.assimilates');
    return cells;
  }
  const applies =
    (x.b === 'paal' && (s.tense === 'future' || (s.tense === 'infinitive' && x.facts.infinitive === 'merged'))) ||
    (x.b === 'nifal' && (s.tense === 'past' || s.tense === 'present') && (x.L[0] === 'נ' || x.facts.firstLetter === 'merges')) ||
    x.b === 'hifil' ||
    x.b === 'hufal';
  if (!applies || c1.vowel !== 'shva') return cells;
  const next = cells[k + 1];
  if (!next) return cells;
  cells.splice(k, 1);
  next.dagesh = true;
  notes.push('nun.assimilates');
  return cells;
}

function firstNun(cells: RCell[], s: Spec, x: Ctx, notes: RuleId[]): RCell[] {
  if (x.b === 'paal' && s.tense === 'infinitive' && x.facts.infinitive === 'short') {
    notes.push('nun.assimilates');
    return cells;
  }
  if (x.facts.firstLetter === 'merges' || x.facts.firstLetter === 'drops') return mergeFirst(cells, s, x, notes);
  if (x.b === 'paal' && s.tense === 'infinitive' && x.facts.infinitive === 'short') notes.push('nun.assimilates');
  return cells;
}

function firstYod(cells: RCell[], s: Spec, x: Ctx, notes: RuleId[]): RCell[] {
  const type = x.facts.firstLetter ?? 'stays';
  const k = at(cells, 0);
  const c1 = cells[k];
  const pre = cells[k - 1];
  if (x.b === 'paal' && s.tense === 'infinitive' && x.facts.infinitive === 'short') {
    notes.push('yod.drops');
    return cells;
  }
  if (!c1) return cells;
  if (type === 'merges' && x.b === 'paal' && s.tense === 'infinitive' && x.facts.infinitive !== 'merged') {
    if (c1.vowel === 'shva') delete c1.vowel;
    return cells;
  }
  if (type === 'merges') return mergeFirst(cells, s, x, notes);
  switch (x.b) {
    case 'paal':
      if (type === 'drops') {
        if (s.tense === 'future' && pre) {
          pre.vowel = 'tsere';
          cells.splice(k, 1);
          const k2 = at(cells, 1);
          const c2 = cells[k2];
          if (s.shape === 'closed' && c2 && x.fvName === 'e') c2.vowel = 'patah';
          notes.push('yod.drops');
        } else if (s.tense === 'imperative') {
          cells.splice(k, 1);
          notes.push('yod.drops');
        } else if (s.tense === 'infinitive' && c1.vowel === 'shva') {
          delete c1.vowel;
        }
      } else if (s.tense === 'future' && pre) {
        pre.vowel = 'hiriq';
        if (c1.vowel === 'shva') delete c1.vowel;
      } else if (s.tense === 'infinitive' && x.facts.infinitive !== 'short' && c1.vowel === 'shva') {
        delete c1.vowel;
      }
      return cells;
    case 'nifal':
      if ((s.tense === 'past' || s.tense === 'present') && pre && c1.vowel === 'shva') {
        pre.vowel = 'holam';
        cells.splice(k, 1);
        notes.push('yod.to_o');
      } else if (s.tense !== 'past' && s.tense !== 'present') {
        c1.letter = 'ו';
        delete c1.dot;
        notes.push('yod.to_o');
      }
      return cells;
    case 'hifil':
      if (pre && c1.vowel === 'shva') {
        pre.vowel = 'holam';
        cells.splice(k, 1);
        notes.push('yod.to_o');
      }
      return cells;
    case 'hufal':
      if (c1.vowel === 'shva') {
        cells.splice(k, 1);
        notes.push('yod.to_o');
      }
      return cells;
    default:
      return cells;
  }
}

/** In nif'al, the prefix before a first letter that takes no dagesh gets a long vowel. */
function nifalLengthen(cells: RCell[], s: Spec, x: Ctx): void {
  if (x.b !== 'nifal' || s.tense === 'past' || s.tense === 'present') return;
  const pre = cells[at(cells, 0) - 1];
  if (pre && (pre.vowel === 'hiriq' || pre.vowel === 'segol')) pre.vowel = 'tsere';
}

function firstGuttural(cells: RCell[], s: Spec, x: Ctx, notes: RuleId[]): RCell[] {
  const g = x.L[0] as string;
  const k = at(cells, 0);
  const c1 = cells[k];
  if (!c1) return cells;
  const pre = cells[k - 1];
  const seg = g === 'א';
  const closed = x.facts.firstGuttural === 'closed';
  const hataf = (v: Vowel, allowClosed: boolean) => {
    if (c1.vowel !== 'shva') return;
    if (allowClosed && closed) {
      c1.keepShva = true;
      return;
    }
    c1.vowel = v;
    notes.push('guttural.hataf');
  };
  switch (x.b) {
    case 'paal':
      if (s.tense === 'infinitive' && pre) {
        pre.vowel = seg ? 'segol' : 'patah';
        notes.push('guttural.prefix_a');
        hataf(seg ? 'hatafSegol' : 'hatafPatah', true);
      } else if (s.tense === 'future' && pre) {
        if (x.alefGroup) {
          pre.vowel = 'holam';
          if (s.first) {
            cells.splice(k, 1);
          } else {
            pre.noVav = true;
            delete c1.vowel;
          }
        } else {
          const he = x.L[2] === 'ה' && 'הח'.includes(g) && !['חזה', 'חנה'].includes(x.facts.root);
          const segol = x.fvName === 'a' || s.first || seg || he;
          pre.vowel = segol ? 'segol' : 'patah';
          notes.push('guttural.prefix_a');
          hataf(segol ? 'hatafSegol' : 'hatafPatah', true);
        }
      } else if (s.tense === 'imperative' && s.shape === 'vow' && seg && GUTT.includes(x.L[1] as string)) {
        c1.vowel = 'segol';
        const c2 = cells[at(cells, 1)];
        if (c2) c2.vowel = 'hatafSegol';
        notes.push('guttural.hataf');
      } else if (s.tense === 'imperative' && (s.shape !== 'vow' || x.L[2] === 'ה')) {
        hataf(seg ? 'hatafSegol' : 'hatafPatah', false);
        const c2 = cells[at(cells, 1)];
        if (x.alefGroup && x.facts.root !== 'אהב' && x.L[2] !== 'ה' && c2) c2.vowel = 'holam';
      }
      return cells;
    case 'nifal':
      if (s.tense === 'past' || s.tense === 'present') {
        if (pre) {
          const full = g === 'ע' && x.L[2] === 'ה' && cells[k + 1]?.vowel !== 'shva';
          pre.vowel = full ? 'patah' : 'segol';
          notes.push('guttural.prefix_a');
          hataf(full ? 'hatafPatah' : 'hatafSegol', true);
        }
      } else {
        nifalLengthen(cells, s, x);
      }
      return cells;
    case 'hifil':
      if (s.tense === 'past' && pre) {
        pre.vowel = 'segol';
        notes.push('guttural.prefix_a');
        hataf('hatafSegol', true);
      } else if (closed && c1.vowel === 'shva') {
        c1.keepShva = true;
      }
      return cells;
    case 'hufal':
      if (closed && c1.vowel === 'shva') {
        c1.keepShva = true;
      } else if (pre && c1.vowel === 'shva') {
        pre.vowel = 'qamatz';
        c1.vowel = 'hatafQamatz';
        notes.push('guttural.prefix_a');
      }
      return cells;
    default:
      return cells;
  }
}

const FULL_OF_HATAF: Readonly<Partial<Record<Vowel, Vowel>>> = { hatafPatah: 'patah', hatafSegol: 'segol', hatafQamatz: 'qamatz' };

/** Two hataf vowels never stand side by side: the first becomes the full vowel. */
function noDoubleHataf(cells: RCell[]): RCell[] {
  cells.forEach((c, i) => {
    const next = cells[i + 1];
    const full = c.vowel ? FULL_OF_HATAF[c.vowel] : undefined;
    if (full && next && next.vowel === 'shva' && !next.keepShva && 'אהחע'.includes(next.letter) && i + 1 !== cells.length - 1) {
      c.vowel = full;
    }
  });
  return cells;
}

function firstResh(cells: RCell[], s: Spec, x: Ctx): RCell[] {
  nifalLengthen(cells, s, x);
  return cells;
}

function middleGuttural(cells: RCell[], s: Spec, x: Ctx, notes: RuleId[]): RCell[] {
  const mid = x.L[1] as string;
  const k = at(cells, 1);
  const c2 = cells[k];
  if (!c2) return cells;
  if (x.b === 'paal') {
    if (GUTT.includes(mid) && s.tense === 'imperative' && s.shape === 'vow') {
      const c1 = cells[at(cells, 0)];
      if (c1 && c1.vowel === 'hiriq') c1.vowel = 'patah';
    }
    if (GUTT.includes(mid) && x.fvName === 'a' && (s.tense === 'future' || s.tense === 'imperative')) notes.push('paal.future.guttural_a');
  } else if ((x.b === 'piel' || x.b === 'pual' || x.b === 'hitpael') && 'החע'.includes(mid) && x.facts.lengthens) {
    const prev = cells[k - 1];
    const longer = prev?.vowel ? LENGTHEN[prev.vowel] : undefined;
    if (prev && longer) prev.vowel = longer;
  }
  return cells;
}

function lastGuttural(cells: RCell[], s: Spec, x: Ctx, notes: RuleId[]): RCell[] {
  const c3 = cells[at(cells, 2)];
  const c2 = cells[at(cells, 1)];
  if (!c3 || !c2) return cells;
  if (c3.vowel === 'shva') c3.keepShva = true;
  if (s.shape === 'base' || s.shape === 'closed') {
    if (x.b === 'paal' && (s.tense === 'future' || s.tense === 'imperative') && c2.vowel === 'tsere') c2.vowel = 'patah';
  }
  if (s.tense === 'present' && s.ending === 'et' && c3.vowel === 'segol') {
    c3.vowel = 'patah';
    if (c2.vowel === 'segol') c2.vowel = 'patah';
  }
  if (x.b === 'paal' && x.fvName === 'a' && (s.tense === 'future' || s.tense === 'imperative')) notes.push('paal.future.guttural_a');
  return cells;
}

function lastAlef(cells: RCell[], s: Spec, x: Ctx, notes: RuleId[]): RCell[] {
  const c3 = cells[at(cells, 2)];
  const c2 = cells[at(cells, 1)];
  if (!c3 || !c2) return cells;
  if (c3.vowel === 'shva') delete c3.vowel;
  if (s.tense === 'present' && s.ending === 'et' && c3.vowel === 'segol') {
    delete c3.vowel;
    if (c2.vowel === 'segol') c2.vowel = 'tsere';
  }
  if (c2.vowel === 'patah') {
    if (s.shape === 'base') c2.vowel = 'qamatz';
    else if (s.shape === 'closed') {
      c2.vowel = x.b !== 'paal' ? 'tsere' : s.tense === 'past' ? 'qamatz' : 'segol';
    }
  }
  if (x.b === 'paal' && (x.presentType === 'stativeE' || TSERE_PAST_ROOTS.includes(x.facts.root)) && s.tense === 'past' && s.shape !== 'vow' && c2.vowel) c2.vowel = 'tsere';
  if (x.b === 'paal' && x.fvName === 'a' && (s.tense === 'future' || s.tense === 'imperative')) notes.push('paal.future.guttural_a');
  notes.push('final_alef.silent');
  return cells;
}

/** Last letter of any root: a ח or ע keeps its silent shva, an א never has one. */
function finishLast(cells: RCell[], idx: number, letter: string): RCell[] {
  const c = cells[at(cells, idx)];
  if (!c) return cells;
  if (c.vowel === 'shva' && 'חע'.includes(letter)) c.keepShva = true;
  if (c.vowel === 'shva' && letter === 'א') delete c.vowel;
  return cells;
}

/** The regular template with the class rules of a three-letter root applied. */
function regularForm(x: Ctx, s: Spec, base: Built): Built {
  const notes: RuleId[] = [];
  let cells = cp(base.cells);
  const [a, b, c] = x.L as [string, string, string];
  if (a === 'נ') cells = firstNun(cells, s, x, notes);
  else if (a === 'י') cells = firstYod(cells, s, x, notes);
  else if (GUTT.includes(a)) cells = firstGuttural(cells, s, x, notes);
  else if (a === 'ר') cells = firstResh(cells, s, x);
  if (GUTT_R.includes(b)) cells = middleGuttural(cells, s, x, notes);
  if (c === 'א') cells = lastAlef(cells, s, x, notes);
  else if (c === 'ח' || c === 'ע') cells = lastGuttural(cells, s, x, notes);
  return { cells: noDoubleHataf(cells), ...(base.rule ? { rule: base.rule } : {}), rules: notes };
}

// ---------------------------------------------------------------- last ה

function heForm(x: Ctx, s: Spec): Built {
  const m = (i: number, v?: Vowel, e?: Partial<Cell>) => mk(x, i, v, e);
  const b = x.b;
  const dbl = b === 'piel' || b === 'pual' || b === 'hitpael';
  const d: Partial<Cell> = dbl ? { dagesh: true } : {};
  const head = b === 'hitpael' ? headCells(x) : { cells: [] as RCell[] };
  const c1 = (v: Vowel): RCell[] => m(0, v);
  let front: RCell[];
  let tail: RCell[];
  const c2v = b === 'paal' || b === 'piel' ? 'hiriq' : 'tsere';
  const yodEnds = (ending: Ending): RCell[] => {
    // C2 with the vowel of the ending, then the letters of the ending.
    switch (ending) {
      case 'i':
        return [...m(1, 'hiriq', d), lc('י')];
      case 'u':
        return [...m(1, 'kubbutz', d)];
      default:
        return [];
    }
  };
  switch (s.tense) {
    case 'infinitive': {
      const mid = m(1, 'holam', d);
      switch (b) {
        case 'paal':
          front = [lc('ל', 'hiriq'), ...c1('shva')];
          break;
        case 'nifal':
          front = [lc('ל', 'shva'), lc('ה', 'hiriq'), ...m(0, 'qamatz', { dagesh: true })];
          break;
        case 'piel':
          front = [lc('ל', 'shva'), ...c1('patah')];
          break;
        case 'hifil':
          front = [lc('ל', 'shva'), lc('ה', 'patah'), ...c1('shva')];
          break;
        default:
          front = [lc('ל', 'shva'), lc('ה', 'hiriq'), ...head.cells];
      }
      tail = [...mid, lc('ת')];
      break;
    }
    case 'present': {
      switch (b) {
        case 'paal':
          front = c1(x.presentType === 'active' ? 'holam' : 'qamatz');
          break;
        case 'nifal':
          front = [lc('נ', 'hiriq'), ...c1('shva')];
          break;
        case 'piel':
          front = [lc('מ', 'shva'), ...c1('patah')];
          break;
        case 'pual':
          front = [lc('מ', 'shva'), ...c1('kubbutz')];
          break;
        case 'hifil':
          front = [lc('מ', 'patah'), ...c1('shva')];
          break;
        case 'hufal':
          front = [lc('מ', 'kubbutz'), ...c1('shva')];
          break;
        default:
          front = [lc('מ', 'hiriq'), ...head.cells];
      }
      const eit = b === 'nifal' || b === 'hufal';
      tail =
        s.kind === 'ms'
          ? [...m(1, 'segol', d), lc('ה')]
          : s.kind === 'fs'
            ? eit
              ? [...m(1, 'tsere', d), lc('י'), lc('ת')]
              : [...m(1, 'qamatz', d), lc('ה')]
            : s.kind === 'mp'
              ? [...m(1, 'hiriq', d), lc('י'), lc('מ')]
              : [...m(1, 'holam', d), lc('ת')];
      break;
    }
    case 'past': {
      switch (b) {
        case 'paal':
          front = c1(s.pl2 ? 'shva' : 'qamatz');
          break;
        case 'nifal':
          front = [lc('נ', 'hiriq'), ...c1('shva')];
          break;
        case 'piel':
          front = c1('hiriq');
          break;
        case 'pual':
          front = c1('kubbutz');
          break;
        case 'hifil':
          front = [lc('ה', 'hiriq'), ...c1('shva')];
          break;
        case 'hufal':
          front = [lc('ה', 'kubbutz'), ...c1('shva')];
          break;
        default:
          front = [lc('ה', 'hiriq'), ...head.cells];
      }
      if (s.slot === 'past3ms') tail = [...m(1, 'qamatz', d), lc('ה')];
      else if (s.slot === 'past3fs') tail = [...m(1, 'shva', d), lc('ת', 'qamatz', { soft: true }), lc('ה')];
      else if (s.slot === 'past3p') tail = [...m(1, 'kubbutz', d)];
      else {
        const t: Cell[] = (PAST_TAILS[s.slot] as readonly Cell[]).map((c) => ({ ...c }));
        if (s.slot === 'past2fs') t[0] = lc('ת');
        tail = [...m(1, c2v, d), lc('י'), ...cp(t)];
      }
      break;
    }
    case 'future': {
      switch (b) {
        case 'paal':
          front = c1('shva');
          break;
        case 'nifal':
          front = m(0, 'qamatz', { dagesh: true });
          break;
        case 'piel':
          front = c1('patah');
          break;
        case 'pual':
          front = c1('kubbutz');
          break;
        case 'hifil':
        case 'hufal':
          front = c1('shva');
          break;
        default:
          front = head.cells;
      }
      front = [futurePrefix(b, s.letter, s.first), ...front];
      tail =
        s.ending === 'i'
          ? yodEnds('i')
          : s.ending === 'u'
            ? yodEnds('u')
            : s.ending === 'na'
              ? [...m(1, 'segol', d), lc('י'), ...cp(NA)]
              : [...m(1, 'segol', d), lc('ה')];
      break;
    }
    default: {
      switch (b) {
        case 'paal':
          front = c1('shva');
          break;
        case 'nifal':
          front = [lc('ה', 'hiriq'), ...m(0, 'qamatz', { dagesh: true })];
          break;
        case 'piel':
          front = c1('patah');
          break;
        case 'hifil':
          front = [lc('ה', 'patah'), ...c1('shva')];
          break;
        default:
          front = [lc('ה', 'hiriq'), ...head.cells];
      }
      tail =
        s.ending === 'i'
          ? yodEnds('i')
          : s.ending === 'u'
            ? yodEnds('u')
            : s.ending === 'na'
              ? [...m(1, 'segol', d), lc('י'), ...cp(NA)]
              : [...m(1, 'tsere', d), lc('ה')];
    }
  }
  return { cells: [...front, ...tail], ...(head.rule ? { rule: head.rule } : {}) };
}

// ---------------------------------------------------------------- hollow roots

const FIRST_LENGTH = 'אהחער';

function hollowMiddle(x: Ctx): RCell[] {
  const mv = x.facts.middleVowel ?? 'u';
  if (mv === 'o') return mk(x, 0, 'holam');
  if (mv === 'i') return [...mk(x, 0, 'hiriq'), lc('י')];
  return mk(x, 0, 'kubbutz');
}

function hollowForm(x: Ctx, s: Spec): Built {
  const m = (i: number, v?: Vowel, e?: Partial<Cell>) => mk(x, i, v, e);
  const last = x.L[2] as string;
  const alef = last === 'א';
  const tail = (): Cell[] => (PAST_TAILS[s.slot] as readonly Cell[]).map((c) => ({ ...c }));
  const pre = (letter: string, v: Vowel) => lc(letter, v);
  const end = (cells: RCell[], e: Ending | 'na' | null): RCell[] => (e && e !== 'na' ? addEnding(cells, e) : cells);
  let cells: RCell[] = [];
  let mid = false;
  const replaced = 'חע'.includes(last) || (last === 'א' && (x.facts.middleVowel ?? 'u') === 'i');
  const v0: Vowel = x.presentType === 'stativeE' ? 'tsere' : 'qamatz';
  switch (x.b) {
    case 'paal': {
      if (s.tense === 'infinitive') {
        cells = [lc('ל', 'qamatz'), ...hollowMiddle(x), ...m(2)];
        mid = true;
      } else if (s.tense === 'present') {
        cells = end([...m(0, v0), ...m(2)], s.ending === 'et' ? 'ah' : s.ending);
      } else if (s.tense === 'past') {
        if (s.shape === 'closed') {
          cells = joinEnding([...m(0, alef ? 'qamatz' : 'patah'), ...m(2, 'shva')], tail());
        } else {
          cells = end([...m(0, v0), ...m(2)], s.ending);
        }
      } else {
        mid = true;
        const st = withShape(
          (sh) => ({ cells: [...(sh === 'closed' && replaced ? m(0, 'patah') : hollowMiddle(x)), ...m(2, sh === 'closed' ? 'shva' : undefined)] }),
          s.ending,
        );
        if (s.shape === 'closed' && replaced) mid = false;
        cells = s.tense === 'future' ? [pre(s.letter, 'qamatz'), ...st.cells] : st.cells;
      }
      break;
    }
    case 'nifal': {
      mid = true;
      const g = FIRST_LENGTH.includes(x.L[0] as string);
      const nd = (v: Vowel = 'holam'): RCell[] => m(0, v, { dagesh: true });
      if (s.tense === 'infinitive') cells = [lc('ל', 'shva'), pre('ה', g ? 'tsere' : 'hiriq'), ...nd(), ...m(2)];
      else if (s.tense === 'present') {
        const base = [pre('נ', s.kind === 'ms' ? 'qamatz' : 'shva'), ...m(0, 'holam'), ...m(2)];
        cells = end(base, s.ending === 'et' ? 'ah' : s.ending);
      } else if (s.tense === 'past') {
        if (s.shape === 'closed') {
          cells = [pre('נ', 'shva'), ...m(0, 'kubbutz'), ...m(2, 'holam'), ...tail()];
        } else {
          cells = end([pre('נ', 'qamatz'), ...m(0, 'holam'), ...m(2)], s.ending);
        }
      } else {
        const st = withShape((sh) => ({ cells: [...nd(), ...m(2, sh === 'closed' ? 'shva' : undefined)] }), s.ending);
        if (s.tense === 'future') {
          const p = futurePrefix('nifal', s.letter, s.first);
          if (g) p.vowel = 'tsere';
          cells = [p, ...st.cells];
        } else cells = [pre('ה', g ? 'tsere' : 'hiriq'), ...st.cells];
      }
      break;
    }
    case 'hifil': {
      const yod = (): RCell[] => [...m(0, 'hiriq'), lc('י')];
      mid = true;
      if (s.tense === 'infinitive') cells = [lc('ל', 'shva'), pre('ה', 'qamatz'), ...yod(), ...m(2)];
      else if (s.tense === 'present') {
        cells = end([pre('מ', s.kind === 'ms' ? 'tsere' : 'shva'), ...yod(), ...m(2)], s.ending === 'et' ? 'ah' : s.ending);
      } else if (s.tense === 'past') {
        if (s.shape === 'closed') {
          mid = false;
          cells = joinEnding([pre('ה', s.pl2 ? (GUTT.includes(x.L[0] as string) ? 'patah' : 'hatafPatah') : 'tsere'), ...m(0, alef ? 'tsere' : 'patah'), ...m(2, 'shva')], tail());
        } else cells = end([pre('ה', 'tsere'), ...yod(), ...m(2)], s.ending);
      } else {
        const st = withShape(
          (sh) => ({
            cells:
              sh === 'closed'
                ? [...m(0, 'tsere'), ...m(2, 'shva')]
                : sh === 'base' && s.tense === 'imperative'
                  ? [...m(0, 'tsere'), ...m(2)]
                  : [...yod(), ...m(2)],
          }),
          s.ending,
        );
        if (s.shape === 'closed' || (s.tense === 'imperative' && s.shape === 'base')) mid = false;
        cells = [s.tense === 'future' ? pre(s.letter, 'qamatz') : pre('ה', 'qamatz'), ...st.cells];
      }
      break;
    }
    case 'hufal':
      cells = hufalHollow(x, s, 2, false);
      if (last === 'א') hufalAlef(cells, s);
      break;
    default:
      break;
  }
  const rule: RuleId = mid ? 'hollow.vowel_middle' : 'hollow.no_middle';
  return { cells: finishLast(cells, 2, last), rules: x.b === 'hifil' && s.tense === 'past' && s.shape !== 'closed' ? ['hollow.vowel_middle'] : [rule] };
}

/** Huf'al of a hollow root with a last א: qamatz before it at the base, tsere before an ending (הוּבָא, מוּבֵאת, הוּבֵאתִי). */
function hufalAlef(cells: RCell[], s: Spec): void {
  const c1 = cells[at(cells, 0)];
  const c3 = cells[at(cells, 2)];
  if (!c1 || !c3) return;
  if (s.tense === 'present' && s.kind === 'fs') {
    c1.vowel = 'tsere';
    delete c3.vowel;
  } else if (c1.vowel === 'patah') {
    c1.vowel = s.shape === 'base' ? 'qamatz' : 'tsere';
  }
}

/** Huf'al of a hollow root (letter 2 is the last) or a doubled root (letter 1 is the last, `dbl`). */
function hufalHollow(x: Ctx, s: Spec, z: number, dbl: boolean): RCell[] {
  const m = (i: number, v?: Vowel, e?: Partial<Cell>) => mk(x, i, v, e);
  const tail = (): Cell[] => (PAST_TAILS[s.slot] as readonly Cell[]).map((c) => ({ ...c }));
  const dg: Partial<Cell> = dbl ? { dagesh: true } : {};
  if (s.tense === 'present') {
    const kind = s.kind;
    const c0: Vowel = kind === 'ms' ? 'qamatz' : dbl ? 'patah' : kind === 'fs' ? 'segol' : 'qamatz';
    const cells = [lc('מ', 'kubbutz'), ...m(0, c0), ...m(z, undefined, kind === 'ms' ? {} : dg)];
    return kind === 'ms' ? cells : addEnding(cells, kind === 'fs' ? (dbl ? 'ah' : 'et') : kind === 'mp' ? 'im' : 'ot');
  }
  if (s.tense === 'past') {
    if (s.shape === 'closed') return joinEnding([lc('ה', 'kubbutz'), ...m(0, 'patah'), ...m(z, 'shva')], tail());
    if (s.shape === 'base') return [lc('ה', 'kubbutz'), ...m(0, 'patah'), ...m(z)];
    return addEnding([lc('ה', 'kubbutz'), ...m(0, dbl ? 'patah' : 'shva'), ...m(z, undefined, dg)], s.ending as Ending);
  }
  const st = withShape(
    (sh) => ({
      cells:
        sh === 'closed'
          ? [...m(0, 'patah'), ...m(z, 'shva')]
          : sh === 'vow'
            ? [...m(0, dbl ? 'patah' : 'shva'), ...m(z, undefined, dg)]
            : [...m(0, 'patah'), ...m(z)],
    }),
    s.ending,
  );
  return [lc(s.letter, 'kubbutz'), ...st.cells];
}

// ---------------------------------------------------------------- doubled roots in hif'il and huf'al

function doubledForm(x: Ctx, s: Spec): Built {
  const m = (i: number, v?: Vowel, e?: Partial<Cell>) => mk(x, i, v, e);
  const last = x.L[1] as string;
  const dg: Partial<Cell> = { dagesh: true };
  if (x.b === 'hufal') return { cells: lengthenDoubled(finishLast(hufalHollow(x, s, 1, true), 1, last), x), rules: ['doubled.merged'] };
  const tail = (): Cell[] => (PAST_TAILS[s.slot] as readonly Cell[]).map((c) => ({ ...c }));
  let cells: RCell[];
  const withEnd = (stemV: Vowel, e: Ending | 'na' | null, pre: RCell[]): RCell[] => {
    const st = withShape(
      (sh) => ({
        cells:
          sh === 'closed'
            ? [...m(0, 'tsere'), ...m(1, 'shva')]
            : sh === 'vow'
              ? [...m(0, stemV), ...m(1, undefined, dg)]
              : [...m(0, 'tsere'), ...m(1)],
      }),
      e,
    );
    return [...pre, ...st.cells];
  };
  switch (s.tense) {
    case 'infinitive':
      cells = [lc('ל', 'shva'), lc('ה', 'qamatz'), ...m(0, 'tsere'), ...m(1)];
      break;
    case 'present': {
      const base = [lc('מ', s.kind === 'ms' ? 'tsere' : 'shva'), ...m(0, s.kind === 'ms' ? 'tsere' : 'hiriq'), ...m(1, undefined, s.kind === 'ms' ? {} : dg)];
      cells = s.kind === 'ms' ? base : addEnding(base, s.ending === 'et' ? 'ah' : (s.ending as Ending));
      break;
    }
    case 'past':
      if (s.shape === 'closed') {
        cells = joinEnding([lc('ה', s.pl2 ? (GUTT.includes(x.L[0] as string) ? 'patah' : 'hatafPatah') : 'tsere'), ...m(0, 'patah'), ...m(1, 'shva')], tail());
      } else if (s.shape === 'base') cells = [lc('ה', 'tsere'), ...m(0, 'tsere'), ...m(1)];
      else cells = addEnding([lc('ה', 'tsere'), ...m(0, 'tsere'), ...m(1, undefined, dg)], s.ending as Ending);
      break;
    case 'future':
      cells = withEnd('tsere', s.ending, [lc(s.letter, 'qamatz')]);
      break;
    default:
      cells = withEnd('tsere', s.ending, [lc('ה', 'qamatz')]);
  }
  return { cells: lengthenDoubled(finishLast(cells, 1, last), x), rules: ['doubled.merged'] };
}

/** A doubled ר or guttural takes no dagesh, so the vowel before it lengthens. */
function lengthenDoubled(cells: RCell[], x: Ctx): RCell[] {
  if (!GUTT_R.includes(x.L[1] as string)) return cells;
  const k = at(cells, 1);
  const prev = cells[k - 1];
  if (k > 0 && cells[k]?.dagesh && prev?.vowel && (prev.vowel === 'hiriq' || prev.vowel === 'patah')) prev.vowel = LENGTHEN[prev.vowel] as Vowel;
  return cells;
}

// ---------------------------------------------------------------- polel

function polelForm(x: Ctx, s: Spec): Built {
  const m = (i: number, v?: Vowel, e?: Partial<Cell>) => mk(x, i, v, e);
  const b = x.b;
  const head = b === 'hitpael' ? headCells(x) : { cells: [] as RCell[] };
  const c0 = (): RCell[] => {
    if (b === 'hitpael') {
      const h = head.cells.map((c) => ({ ...c }));
      const lastHead = h[h.length - 1];
      if (lastHead) lastHead.vowel = 'holam';
      return h;
    }
    return m(0, 'holam');
  };
  const mid = (sh: Stem, kind?: string): Vowel => {
    if (sh === 'vow') return 'shva';
    if (b === 'pual') return kind === 'fs' ? 'segol' : sh === 'closed' ? 'patah' : s.tense === 'present' ? 'qamatz' : 'patah';
    return sh === 'closed' && s.tense === 'past' ? 'patah' : 'tsere';
  };
  const core = (sh: Stem, v?: Vowel): RCell[] => [...c0(), ...m(1, v ?? mid(sh)), ...m(2, sh === 'closed' ? 'shva' : undefined)];
  let cells: RCell[];
  switch (s.tense) {
    case 'infinitive':
      cells = [lc('ל', 'shva'), ...(b === 'hitpael' ? [lc('ה', 'hiriq')] : []), ...core('base')];
      break;
    case 'present': {
      const v: Vowel = s.kind === 'fs' ? 'segol' : b === 'pual' ? 'qamatz' : s.kind === 'ms' ? mid('base') : 'shva';
      const pre = PRESENT_PREFIX[b];
      const base = [...(pre ? [{ ...pre }] : []), ...core('base', v)];
      cells = s.kind === 'ms' ? base : addEnding(base, s.ending as Ending);
      break;
    }
    case 'past':
      if (s.shape === 'closed') {
        cells = joinEnding([...(b === 'hitpael' ? [lc('ה', 'hiriq')] : []), ...core('closed')], PAST_TAILS[s.slot] as readonly Cell[]);
      } else if (s.shape === 'base') cells = [...(b === 'hitpael' ? [lc('ה', 'hiriq')] : []), ...core('base')];
      else cells = addEnding([...(b === 'hitpael' ? [lc('ה', 'hiriq')] : []), ...core('vow')], s.ending as Ending);
      break;
    case 'future': {
      const st = withShape((sh) => ({ cells: core(sh) }), s.ending);
      cells = [futurePrefix(b, s.letter, s.first), ...st.cells];
      break;
    }
    default: {
      const st = withShape((sh) => ({ cells: core(sh, sh === 'closed' ? 'tsere' : undefined) }), s.ending);
      cells = [...(b === 'hitpael' ? [lc('ה', 'hiriq')] : []), ...st.cells];
    }
  }
  const last = x.L[2] as string;
  if (s.tense === 'present' && s.kind === 'fs' && 'חע'.includes(last)) {
    for (const c of cells) if ((c.ri === 1 || c.ri === 2) && c.vowel === 'segol') c.vowel = 'patah';
  }
  return { cells: finishLast(cells, 2, last), ...(head.rule ? { rule: head.rule } : {}), rules: ['polel'] };
}

// ---------------------------------------------------------------- four-letter roots

function fourForm(x: Ctx, s: Spec): Built {
  const m = (i: number, v?: Vowel, e?: Partial<Cell>) => mk(x, i, v, e);
  const b = x.b;
  const head = b === 'hitpael' ? headCells(x) : { cells: [] as RCell[] };
  const front = (): RCell[] => {
    if (b === 'piel') return [...m(0, 'patah'), ...m(1, 'shva')];
    if (b === 'pual') return [...m(0, 'kubbutz'), ...m(1, 'shva')];
    return [...head.cells, ...m(1, 'shva')];
  };
  const v3 = (sh: Stem, kind?: string): Vowel => {
    if (sh === 'vow') return 'shva';
    if (b === 'pual') return kind === 'fs' ? 'segol' : 'patah';
    return sh === 'closed' && s.tense === 'past' ? 'patah' : 'tsere';
  };
  const core = (sh: Stem, v?: Vowel, past = false): RCell[] => {
    const f = past && b === 'piel' ? [...m(0, 'hiriq'), ...m(1, 'shva')] : past && b === 'pual' ? [...m(0, 'kubbutz'), ...m(1, 'shva')] : front();
    return [...f, ...m(2, v ?? v3(sh)), ...m(3, sh === 'closed' ? 'shva' : undefined)];
  };
  const hit = b === 'hitpael' ? [lc('ה', 'hiriq')] : [];
  let cells: RCell[];
  switch (s.tense) {
    case 'infinitive':
      cells = [lc('ל', 'shva'), ...hit, ...core('base')];
      break;
    case 'present': {
      const pre = PRESENT_PREFIX[b];
      const v: Vowel = s.kind === 'fs' ? 'segol' : b === 'pual' ? 'qamatz' : s.kind === 'ms' ? v3('base') : 'shva';
      const base = [...(pre ? [{ ...pre }] : []), ...core('base', v)];
      cells = s.kind === 'ms' ? base : addEnding(base, s.ending as Ending);
      break;
    }
    case 'past':
      if (s.shape === 'closed') cells = joinEnding([...hit, ...core('closed', undefined, true)], PAST_TAILS[s.slot] as readonly Cell[]);
      else if (s.shape === 'base') cells = [...hit, ...core('base', undefined, true)];
      else cells = addEnding([...hit, ...core('vow', undefined, true)], s.ending as Ending);
      break;
    case 'future': {
      const st = withShape((sh) => ({ cells: core(sh) }), s.ending);
      cells = [futurePrefix(b, s.letter, s.first), ...st.cells];
      break;
    }
    default: {
      const st = withShape((sh) => ({ cells: core(sh, sh === 'closed' ? 'tsere' : undefined) }), s.ending);
      cells = [...hit, ...st.cells];
    }
  }
  const l2 = x.L[1] as string;
  const l4 = x.L[3] as string;
  const c2 = cells[at(cells, 1)];
  if (c2 && c2.vowel === 'shva' && GUTT.includes(l2)) c2.keepShva = true;
  const c3 = cells[at(cells, 2)];
  if (c3 && 'חע'.includes(l4) && s.tense === 'present' && s.kind === 'fs') {
    c3.vowel = 'patah';
    const c4 = cells[at(cells, 3)];
    if (c4) c4.vowel = 'patah';
  }
  if (c3 && l4 === 'א') {
    if (c3.vowel === 'patah') c3.vowel = s.shape === 'base' ? 'qamatz' : 'tsere';
    if (s.tense === 'present' && s.kind === 'fs' && c3.vowel === 'segol') {
      c3.vowel = 'tsere';
      const c4 = cells[at(cells, 3)];
      if (c4) delete c4.vowel;
    }
  }
  return { cells: finishLast(cells, 3, l4), ...(head.rule ? { rule: head.rule } : {}) };
}

// ---------------------------------------------------------------- entry

const PSEUDO_BINYAN: readonly Binyan[] = ['piel', 'pual', 'hitpael'];

function withRoot(facts: VerbFacts, root: string): Ctx {
  return makeCtx({ ...facts, root });
}

/** Builds every form of a root in a binyan from filled facts. Never throws for a root of three or four letters. */
export function buildForms(facts: VerbFacts): Partial<Record<FormSlot, VerbForm>> {
  const x = makeCtx(facts);
  const L = x.L;
  const forms: Partial<Record<FormSlot, VerbForm>> = {};
  const specs = specsFor(x.b);
  const classes = classify(facts);
  const polel = PSEUDO_BINYAN.includes(x.b);
  let build: (s: Spec) => Built;
  if (L.length === 4) {
    build = (s) => fourForm(x, s);
  } else if (classes.includes('hollow')) {
    const [a, mid, c] = L as [string, string, string];
    if (polel && (facts.intensive ?? 'polel') === 'polel') {
      const px = withRoot(facts, a + c + c);
      build = (s) => polelForm(px, s);
    } else if (polel) {
      const px = withRoot(facts, a + (facts.intensive === 'vav' ? mid : 'י') + c);
      build = (s) => {
        const b0 = regularForm(px, s, template(px, s));
        return mid === 'ו' && facts.intensive === 'doubled' ? { ...b0, rules: [...(b0.rules ?? []), 'hollow.yod_middle'] } : b0;
      };
    } else build = (s) => hollowForm(x, s);
  } else if (classes.includes('doubled')) {
    const [a, b2] = L as [string, string, string];
    if (x.b === 'hifil' || x.b === 'hufal') build = (s) => doubledForm(x, s);
    else if (polel && facts.intensive === 'polel') {
      const px = withRoot(facts, a + b2 + b2);
      build = (s) => polelForm(px, s);
    } else build = (s) => regularForm(x, s, template(x, s));
  } else if (classes.includes('lastHe')) {
    build = (s) => {
      const base = heForm(x, s);
      const out = regularFromHe(x, s, base);
      return out;
    };
  } else {
    build = (s) => regularForm(x, s, template(x, s));
  }
  const yodMerges = x.b === 'nifal' && L.length === 3 && L[0] === 'י' && facts.firstLetter === 'merges' && !classes.includes('hollow');
  const noHollowFp = x.b === 'nifal' && classes.includes('hollow');
  const keepsMiddle = x.b === 'paal' && classes.includes('hollow') && L[2] === 'א' && (facts.middleVowel ?? 'u') !== 'i';
  const lastHe = L[L.length - 1] === 'ה';
  const hollow = classes.includes('hollow');
  for (const s of specs) {
    if (yodMerges && (s.tense === 'infinitive' || s.tense === 'future' || s.tense === 'imperative')) continue;
    const built = build(s);
    if (s.slot === 'past2fs') dropFinalShva(built.cells);
    if (FORMAL_SLOTS.includes(s.slot as (typeof FORMAL_SLOTS)[number]) && !noHollowFp && !keepsMiddle) formalVowel(built.cells, L);
    const made = makeForm(s.slot, x.facts, built);
    if (lastHe || hollow) {
      const kept = made.rules.filter((r) => r !== 'paal.future.guttural_a' && (r !== 'paal.future.a' || !(lastHe || hollow)));
      if (kept.length !== made.rules.length) made.rules = (kept.length ? kept : ['strong.template']) as VerbForm['rules'];
    }
    forms[s.slot] = made;
  }
  return forms;
}

/** Before the formal feminine plural ־נָה a last א takes segol and a last ח or ע takes patah. */
function formalVowel(cells: RCell[], L: readonly string[]): void {
  const last = L[L.length - 1] as string;
  const v: Vowel | undefined = last === 'א' ? 'segol' : 'חע'.includes(last) ? 'patah' : undefined;
  if (!v) return;
  let k = at(cells, L.length - 1);
  if (k < 0) k = at(cells, L.length - 2);
  const prev = cells[k - 1];
  if (k > 0 && prev && prev.vowel && prev.vowel !== 'shva') prev.vowel = v;
}

/** A silent shva under the final ת of the past 2fs is not written after a vowel or a silent letter (נִמְצֵאת, בָּאת). */
function dropFinalShva(cells: Cell[]): void {
  const last = cells[cells.length - 1];
  const prev = cells[cells.length - 2];
  if (last && prev && last.letter === 'ת' && last.vowel === 'shva' && !last.dagesh && prev.vowel !== 'shva') delete last.vowel;
}

/** Last-ה roots: the same class rules as the regular template, plus the final ה rule. */
function regularFromHe(x: Ctx, s: Spec, base: Built): Built {
  const notes: RuleId[] = [];
  let cells = cp(base.cells);
  const [a, b] = x.L as [string, string, string];
  if (a === 'נ') cells = firstNun(cells, s, x, notes);
  else if (a === 'י') cells = firstYod(cells, s, x, notes);
  else if (GUTT.includes(a)) cells = firstGuttural(cells, s, x, notes);
  else if (a === 'ר') cells = firstResh(cells, s, x);
  if (GUTT_R.includes(b)) cells = middleGuttural(cells, s, x, notes);
  notes.push('final_he.ending');
  return { cells: noDoubleHataf(cells), ...(base.rule ? { rule: base.rule } : {}), rules: notes };
}

/** The facts that might change a form of this root in this binyan (a generous list; `conjugate` confirms each by trying its other values). */
export function relevantFacts(facts: VerbFacts): FactName[] {
  const L = Array.from(facts.root);
  const out: FactName[] = [];
  const b = facts.binyan;
  const [a, m, z] = L;
  if (L.length === 3 && a !== undefined && m !== undefined && z !== undefined) {
    const hollow = isHollow(L);
    const doubled = !hollow && m === z && z !== 'ה';
    if (b === 'paal') {
      out.push('futureVowel', 'infinitiveVowel', 'presentType');
      if (hollow) out.push('middleVowel');
      if (GUTT.includes(a)) out.push('firstGuttural');
    } else if ((b === 'nifal' || b === 'hifil' || b === 'hufal') && GUTT.includes(a)) {
      out.push('firstGuttural');
    }
    if ((a === 'נ' || a === 'י') && !hollow) {
      if (b !== 'pual' && b !== 'piel' && b !== 'hitpael') out.push('firstLetter');
      if (b === 'paal') out.push('infinitive');
    }
    if (PSEUDO_BINYAN.includes(b)) {
      if (hollow || doubled) out.push('intensive');
      if ('החע'.includes(m)) out.push('lengthens');
    }
  }
  if (facts.root.includes('ש')) out.push('sin');
  return out;
}
