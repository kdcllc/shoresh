// Nouns, adjectives and action nouns built from a root and a pattern. Pure functions.
// Rules come from the research report and the report's notes. A pattern with no stated
// rule for the root's class is reported in `notBuilt`; no shape is guessed.

import { parseRoot } from '../roots';
import type { Gender } from '../types';
import { renderCells, spellCells, type Cell, type Vowel } from './letters';
import { builtInSin, classify, defaultFacts, type RootClass } from './rootClass';
import { hitpaelHead, lc, makeRoot } from './strong';
import type { FactName, NounCandidate, NounFacts, NounPattern, NounResult, RuleId } from './types';
import { findFamily } from '../seed';
import { VERB_FACTS } from './verbFacts';

type Row = Omit<NounPattern, 'gender' | 'reliability'> & { gender: Gender; reliability?: NounPattern['reliability'] };

const REGULAR_ACTION = ['piel.action', 'hifil.action', 'hitpael.action'];

const ROWS: readonly Row[] = [
  // Action nouns.
  { id: 'paal.action', notation: 'CCiCa', hebrewName: 'פְּעִילָה', kind: 'action', binyan: 'paal', gender: 'feminine', meaning: 'The act of doing the verb, like writing or building.' },
  { id: 'nifal.action', notation: 'hiCaCCut', hebrewName: 'הִפָּעֲלוּת', kind: 'action', binyan: 'nifal', gender: 'feminine', meaning: "The act of a nif'al verb, often something done to oneself." },
  { id: 'piel.action', notation: 'Ci22uC', hebrewName: 'פִּעוּל', kind: 'action', binyan: 'piel', gender: 'masculine', meaning: "The act of doing a pi'el verb, like telling or speaking." },
  { id: 'hifil.action', notation: 'haCCaCa', hebrewName: 'הַפְעָלָה', kind: 'action', binyan: 'hifil', gender: 'feminine', meaning: "The act of doing a hif'il verb, like causing or making." },
  { id: 'hitpael.action', notation: 'hitCa22Cut', hebrewName: 'הִתְפַּעֲלוּת', kind: 'action', binyan: 'hitpael', gender: 'feminine', meaning: "The act of a hitpa'el verb, often done to oneself." },
  // Nouns.
  { id: 'segolate', notation: 'CeCeC', hebrewName: 'קֶטֶל', kind: 'noun', gender: 'masculine', meaning: 'No fixed meaning; some have tsere first, like סֵפֶר.', reliability: 'irregular' },
  { id: 'cocec.measure', notation: 'CoCeC', hebrewName: 'קוֹטֶל', kind: 'noun', gender: 'masculine', meaning: 'A measure or a quality, like size.', reliability: 'irregular' },
  { id: 'profession', notation: 'Ca22aC', hebrewName: 'קַטָּל', kind: 'noun', gender: 'masculine', meaning: 'A person with a trade or a job.' },
  { id: 'cocec.doer', notation: 'CoCeC', hebrewName: 'קוֹטֵל', kind: 'noun', gender: 'masculine', meaning: 'The one who does the action, like a writer.', reliability: 'regular' },
  { id: 'caccan', notation: 'CaCCan', hebrewName: 'קַטְלָן', kind: 'noun', gender: 'masculine', meaning: 'An agent or someone who habitually does the action.' },
  { id: 'miccac', notation: 'miCCaC', hebrewName: 'מִקְטָל', kind: 'noun', gender: 'masculine', meaning: 'A place, result or object connected to the action.' },
  { id: 'miccaca', notation: 'miCCaCa', hebrewName: 'מִקְטָלָה', kind: 'noun', gender: 'feminine', meaning: 'A place or an institution.' },
  { id: 'maccec', notation: 'maCCeC', hebrewName: 'מַקְטֵל', kind: 'noun', gender: 'masculine', meaning: 'A tool or an instrument.' },
  { id: 'maccecah', notation: 'maCCeCa', hebrewName: 'מַקְטֵלָה', kind: 'noun', gender: 'feminine', meaning: 'A machine or a device.' },
  { id: 'maccecet', notation: 'maCCeCet', hebrewName: 'מַקְטֶלֶת', kind: 'noun', gender: 'feminine', meaning: 'A device or an item connected to the action.' },
  { id: 'illness', notation: 'Ca22eCet', hebrewName: 'קַטֶּלֶת', kind: 'noun', gender: 'feminine', meaning: 'An illness or a condition.' },
  { id: 'ticcocet', notation: 'tiCCoCet', hebrewName: 'תִּקְטוֹלֶת', kind: 'noun', gender: 'feminine', meaning: 'A group of things or an abstract idea.' },
  { id: 'cicacon', notation: 'CiCaCon', hebrewName: 'קִטָּלוֹן', kind: 'noun', gender: 'masculine', meaning: 'An abstract thing, a record or a memory.' },
  { id: 'heccec', notation: 'heCCeC', hebrewName: 'הֶקְטֵל', kind: 'noun', gender: 'masculine', meaning: 'A result of an act, like an explanation.' },
  // Adjectives.
  { id: 'cacic', notation: 'CaCiC', hebrewName: 'קָטִיל', kind: 'adjective', gender: 'masculine', meaning: 'Able to be done, as in breakable or edible.' },
  { id: 'cacuc', notation: 'CaCuC', hebrewName: 'קָטוּל', kind: 'adjective', gender: 'masculine', meaning: 'Done already; the result of the action, like written.' },
];

/** The 21 noun, adjective and action-noun patterns the engine knows: action nouns, then nouns, then adjectives. */
export const NOUN_PATTERNS: readonly NounPattern[] = Object.freeze(
  ROWS.map((r) =>
    Object.freeze({
      ...r,
      reliability: r.reliability ?? (REGULAR_ACTION.includes(r.id) ? 'regular' : 'hint'),
    } as NounPattern),
  ),
);

const GUTT = 'אהחע';

/** The noun facts after defaults, built-in verbs and the caller's facts are applied. */
interface Resolved {
  sin: number[];
  firstLetter: NonNullable<NounFacts['firstLetter']>;
  middleVowel: NonNullable<NounFacts['middleVowel']>;
  intensive: NonNullable<NounFacts['intensive']>;
  lengthens: boolean;
}

interface Built {
  cells: Cell[];
  plural?: Cell[];
  rules: RuleId[];
}

interface Ctx {
  L: string[];
  f: Resolved;
  r: (i: number, vowel?: Vowel, extra?: Partial<Cell>) => Cell;
  four: boolean;
  hollow: boolean;
  doubled: boolean;
  he: boolean;
  nun: boolean;
  yod: boolean;
  /** No weak letter beyond gutturals, ר and a last א. */
  plain: boolean;
  lastG: boolean;
}

function makeCtx(bare: string, f: Resolved): Ctx {
  const L = Array.from(bare);
  const classes: RootClass[] = classify({ root: bare });
  const four = classes.includes('fourLetter');
  const hollow = classes.includes('hollow');
  const doubled = classes.includes('doubled');
  const he = classes.includes('lastHe');
  const nun = classes.includes('firstNun');
  const yod = classes.includes('firstYod');
  const { r } = makeRoot({ root: bare, binyan: 'paal', sin: f.sin });
  return {
    L,
    f,
    r,
    four,
    hollow,
    doubled,
    he,
    nun,
    yod,
    plain: !four && !hollow && !doubled && !he && !nun && !yod,
    lastG: 'חע'.includes(L[L.length - 1] as string),
  };
}

// ---------------------------------------------------------------- cell helpers

const copy = (cells: readonly Cell[]): Cell[] => cells.map((c) => ({ ...c }));

/** First root letter with a shva; a first ח keeps a plain shva (מַחְשֵׁב) instead of a hataf. */
const first = (x: Ctx): Cell => x.r(0, 'shva', x.L[0] === 'ח' ? { keepShva: true } : {});

/** The prefix letter of an m- or t- pattern; a hiriq becomes a patah before a first א, ה, ח or ע (מַעֲבָר, מַחְסָן). */
const prefix = (x: Ctx, letter: string, vowel: Vowel): Cell =>
  lc(letter, vowel === 'hiriq' && 'אהחע'.includes(x.L[0] as string) ? 'patah' : vowel);

/** True when a first א, ה, ח or ע changes a hiriq in front of the first root letter into a patah. */
const frontChanged = (x: Ctx): boolean => 'אהחע'.includes(x.L[0] as string);

/** Splits a consonant ו that carries its own holam or kubbutz into the consonant and its vowel letter (צִוּוּי, ווֹתֵר). */
function splitVav(cells: readonly Cell[]): Cell[] {
  return cells.flatMap((c): Cell[] => {
    if (c.letter !== 'ו' || (c.vowel !== 'holam' && c.vowel !== 'kubbutz')) return [{ ...c }];
    const { vowel, ...consonant } = c;
    return [consonant, vowel === 'holam' ? { letter: 'ו', vowel: 'holam' } : { letter: 'ו', dagesh: true }];
  });
}

const frontRule = (x: Ctx): RuleId[] => (frontChanged(x) ? ['guttural.prefix_a'] : []);

/** The plural of a masculine noun with a fixed stem: ־ִים. */
function withIm(cells: readonly Cell[]): Cell[] {
  const out = copy(cells);
  (out[out.length - 1] as Cell).vowel = 'hiriq';
  return [...out, lc('י'), lc('מ')];
}

/** The plural of a feminine noun in ־ָה: ־וֹת. */
function withOt(cells: readonly Cell[]): Cell[] {
  const out = copy(cells).slice(0, -1);
  (out[out.length - 1] as Cell).vowel = 'holam';
  return [...out, lc('ת')];
}

/** The plural of a noun in ־וּת: ־וּיּוֹת. */
function withUyot(cells: readonly Cell[]): Cell[] {
  return [...copy(cells).slice(0, -1), lc('י', 'holam', { dagesh: true }), lc('ת')];
}

// ---------------------------------------------------------------- action nouns

function paalAction(x: Ctx): Built | null {
  if (x.four) return null;
  if (x.hollow) {
    return {
      cells: [x.r(0, 'hiriq'), lc('י'), x.r(2, 'qamatz'), lc('ה')],
      plural: withOt([x.r(0, 'hiriq'), lc('י'), x.r(2, 'qamatz'), lc('ה')]),
      rules: ['noun.action', 'hollow.vowel_middle'],
    };
  }
  if (x.he) {
    return {
      cells: [x.r(0, 'shva'), x.r(1, 'hiriq'), lc('י', 'qamatz', { dagesh: true }), lc('ה')],
      rules: ['noun.action', 'final_he.ending'],
    };
  }
  const cells = [x.r(0, 'shva'), x.r(1, 'hiriq'), lc('י'), x.r(2, 'qamatz'), lc('ה')];
  return { cells, plural: withOt(cells), rules: ['noun.action'] };
}

function nifalAction(x: Ctx): Built | null {
  if (x.four || x.hollow || x.doubled || x.yod) return null;
  const head = lc('ה', 'hiriq');
  if (GUTT.includes(x.L[0] as string) || x.L[0] === 'ר') head.vowel = 'tsere';
  if (x.he) {
    return {
      cells: [head, x.r(0, 'qamatz', { dagesh: true }), x.r(1, 'kubbutz'), lc('ת')],
      rules: ['noun.action', 'final_he.ending'],
    };
  }
  const cells = [head, x.r(0, 'qamatz', { dagesh: true }), x.r(1, 'shva'), x.r(2, 'kubbutz'), lc('ת')];
  return { cells, plural: withUyot(cells), rules: ['noun.action'] };
}

function pielAction(x: Ctx): Built | null {
  const lengthen = x.f.lengthens && !x.four && GUTT.includes(x.L[1] as string);
  const head: Vowel = lengthen ? 'tsere' : 'hiriq';
  if (x.four) {
    const cells = [x.r(0, 'hiriq'), x.r(1, 'shva', { keepShva: GUTT.includes(x.L[1] as string) }), x.r(2, 'kubbutz'), x.r(3)];
    return { cells, plural: withIm(cells), rules: ['noun.regular_action'] };
  }
  if (x.hollow) {
    if (x.f.intensive === 'polel') return null;
    const cells =
      x.f.intensive === 'vav'
        ? [x.r(0, 'hiriq'), lc('ו', undefined, { dagesh: true }), lc('ו', undefined, { dagesh: true }), x.r(2)]
        : [x.r(0, 'hiriq'), lc('י', 'kubbutz', { dagesh: true }), x.r(2)];
    const rules: RuleId[] = ['noun.regular_action'];
    if (x.f.intensive === 'doubled' && x.L[1] === 'ו') rules.push('hollow.yod_middle');
    return { cells, plural: withIm(cells), rules };
  }
  if (x.doubled && x.f.intensive === 'polel') return null;
  if (x.he) {
    return {
      cells: [x.r(0, head), x.r(1, 'kubbutz', { dagesh: true }), lc('י')],
      rules: ['noun.regular_action', 'final_he.ending'],
    };
  }
  const cells = [x.r(0, head), x.r(1, 'kubbutz', { dagesh: true }), x.r(2)];
  return { cells, plural: withIm(cells), rules: ['noun.regular_action'] };
}

function hifilAction(x: Ctx): Built | null {
  if (x.four || x.he) return null;
  const rules: RuleId[] = ['noun.regular_action'];
  let cells: Cell[];
  if (x.hollow || x.doubled) {
    const guttural = GUTT.includes(x.L[0] as string);
    cells = [lc('ה', guttural ? 'segol' : 'hatafPatah'), x.r(0, 'qamatz'), x.r(2, 'qamatz'), lc('ה')];
    rules.push(x.hollow ? 'hollow.no_middle' : 'doubled.merged');
    if (guttural) rules.push('guttural.prefix_a');
  } else if (x.yod && x.f.firstLetter !== 'merges') {
    cells = [lc('ה', 'holam'), x.r(1, 'qamatz'), x.r(2, 'qamatz'), lc('ה')];
    rules.push('yod.to_o');
  } else if ((x.nun || x.yod) && x.f.firstLetter !== 'stays') {
    cells = [lc('ה', 'patah'), x.r(1, 'qamatz', { dagesh: true }), x.r(2, 'qamatz'), lc('ה')];
    rules.push('nun.assimilates');
  } else {
    cells = [lc('ה', 'patah'), first(x), x.r(1, 'qamatz'), x.r(2, 'qamatz'), lc('ה')];
  }
  return { cells, plural: withOt(cells), rules };
}

function hitpaelAction(x: Ctx): Built | null {
  if (x.he && (x.four || x.hollow || x.doubled)) return null;
  const polel = (x.hollow || x.doubled) && x.f.intensive === 'polel';
  const head = hitpaelHead({ r: x.r, letters: x.L });
  const rules: RuleId[] = ['noun.regular_action'];
  if (head.rule) rules.push(head.rule);
  const h = copy(head.cells);
  const lastHead = h[h.length - 1] as Cell;
  let body: Cell[];
  if (x.four) {
    body = [x.r(1, 'shva', { keepShva: GUTT.includes(x.L[1] as string) }), x.r(2, 'shva'), x.r(3, 'kubbutz')];
  } else if (polel) {
    lastHead.vowel = 'holam';
    const [a, b] = x.hollow ? [2, 2] : [1, 2];
    body = [x.r(a, 'shva'), x.r(b, 'kubbutz')];
    rules.push('polel');
  } else if (x.hollow) {
    const letter = x.f.intensive === 'vav' ? 'ו' : 'י';
    body = [lc(letter, 'shva', { dagesh: true }), x.r(2, 'kubbutz')];
    if (x.f.intensive === 'doubled' && x.L[1] === 'ו') rules.push('hollow.yod_middle');
  } else if (x.he) {
    const cells = [lc('ה', 'hiriq'), ...h, x.r(1, 'kubbutz', { dagesh: true }), lc('ת')];
    return { cells, rules: [...rules, 'final_he.ending'] };
  } else {
    if (x.f.lengthens && GUTT.includes(x.L[1] as string) && lastHead.vowel === 'patah') lastHead.vowel = 'qamatz';
    body = [x.r(1, 'shva', { dagesh: true }), x.r(2, 'kubbutz')];
  }
  const cells = [lc('ה', 'hiriq'), ...h, ...body, lc('ת')];
  return { cells, plural: withUyot(cells), rules };
}

// ---------------------------------------------------------------- nouns and adjectives

/** The two vowels of a segolate: segol and segol, or patah for a last ח or ע. */
const segolV = (x: Ctx): Vowel => (x.lastG ? 'patah' : 'segol');

function segolate(x: Ctx): Built | null {
  if (!x.plain || GUTT.includes(x.L[1] as string) || x.L[2] === 'א') return null;
  return {
    cells: [x.r(0, 'segol'), x.r(1, segolV(x)), x.r(2)],
    plural: withIm([x.r(0, 'shva'), x.r(1, 'qamatz'), x.r(2)]),
    rules: ['noun.pattern_hint'],
  };
}

/** A root with no weak letter except possibly a first נ, which these patterns keep (נוֹעַר, נֶהָג). */
const plainOrNun = (x: Ctx): boolean => x.plain || (x.nun && !x.four && !x.hollow && !x.doubled && !x.he);

function cocecMeasure(x: Ctx): Built | null {
  if (!plainOrNun(x)) return null;
  const v: Vowel = x.lastG || GUTT.includes(x.L[1] as string) ? 'patah' : 'segol';
  return { cells: [x.r(0, 'holam'), x.r(1, v), x.r(2)], rules: ['noun.pattern_hint'] };
}

function cocecDoer(x: Ctx): Built | null {
  if (x.four || x.hollow || x.doubled) return null;
  if (x.he) return { cells: [x.r(0, 'holam'), x.r(1, 'segol'), x.r(2)], rules: ['noun.pattern_hint', 'final_he.ending'] };
  return {
    cells: [x.r(0, 'holam'), x.r(1, 'tsere'), x.r(2)],
    plural: withIm([x.r(0, 'holam'), x.r(1, 'shva'), x.r(2)]),
    rules: ['noun.pattern_hint'],
  };
}

function profession(x: Ctx): Built | null {
  // A middle י is a full consonant here (צַיָּר, דַּיָּג); a middle ו has no stated rule.
  const middleYod = x.hollow && x.L[1] === 'י';
  if ((!plainOrNun(x) && !middleYod) || 'אע'.includes(x.L[1] as string)) return null;
  const segol = 'הח'.includes(x.L[1] as string);
  const cells = [x.r(0, segol ? 'segol' : 'patah'), x.r(1, 'qamatz', { dagesh: true }), x.r(2)];
  return { cells, plural: withIm(cells), rules: ['noun.pattern_hint'] };
}

function caccan(x: Ctx): Built | null {
  if (!x.plain) return null;
  const mid = x.L[1] as string;
  const second = x.r(1, 'shva', { keepShva: mid === 'ח' });
  const cells = [x.r(0, 'patah'), second, x.r(2, 'qamatz', { soft: true }), lc('נ')];
  return { cells, plural: withIm(cells), rules: ['noun.pattern_hint'] };
}

function miccac(x: Ctx): Built | null {
  if (x.four || x.hollow || x.doubled || x.nun || x.yod) return null;
  if (x.he) {
    return {
      cells: [prefix(x, 'מ', 'hiriq'), first(x), x.r(1, 'segol'), x.r(2)],
      rules: ['noun.pattern_hint', 'final_he.ending', ...frontRule(x)],
    };
  }
  const cells = [prefix(x, 'מ', 'hiriq'), first(x), x.r(1, 'qamatz'), x.r(2)];
  return { cells, plural: withIm(cells), rules: ['noun.pattern_hint', ...frontRule(x)] };
}

function miccaca(x: Ctx): Built | null {
  if (!x.plain) return null;
  const cells = [prefix(x, 'מ', 'hiriq'), first(x), x.r(1, 'qamatz'), x.r(2, 'qamatz'), lc('ה')];
  return { cells, plural: withOt(cells), rules: ['noun.pattern_hint', ...frontRule(x)] };
}

function maccec(x: Ctx): Built | null {
  if (!x.plain) return null;
  return { cells: [lc('מ', 'patah'), first(x), x.r(1, 'tsere'), x.r(2)], rules: ['noun.pattern_hint'] };
}

function maccecah(x: Ctx): Built | null {
  if (!x.plain) return null;
  const cells = [lc('מ', 'patah'), first(x), x.r(1, 'tsere'), x.r(2, 'qamatz'), lc('ה')];
  return { cells, plural: withOt(cells), rules: ['noun.pattern_hint'] };
}

function maccecet(x: Ctx): Built | null {
  if (!x.plain) return null;
  if (x.L[2] === 'א') return { cells: [lc('מ', 'patah'), first(x), x.r(1, 'tsere'), x.r(2), lc('ת')], rules: ['noun.pattern_hint'] };
  const v = segolV(x);
  return { cells: [lc('מ', 'patah'), first(x), x.r(1, v), x.r(2, v), lc('ת')], rules: ['noun.pattern_hint'] };
}

function illness(x: Ctx): Built | null {
  if (!x.plain) return null;
  if (x.L[2] === 'א') return { cells: [x.r(0, 'patah'), x.r(1, 'tsere', { dagesh: true }), x.r(2), lc('ת')], rules: ['noun.pattern_hint'] };
  const v = segolV(x);
  return { cells: [x.r(0, 'patah'), x.r(1, v, { dagesh: true }), x.r(2, v), lc('ת')], rules: ['noun.pattern_hint'] };
}

function ticcocet(x: Ctx): Built | null {
  if (!x.plain || x.L[2] === 'א') return null;
  return {
    cells: [prefix(x, 'ת', 'hiriq'), first(x), x.r(1, 'holam'), x.r(2, segolV(x)), lc('ת')],
    rules: ['noun.pattern_hint', ...frontRule(x)],
  };
}

function cicacon(x: Ctx): Built | null {
  if (!x.plain) return null;
  return { cells: [x.r(0, 'hiriq'), x.r(1, 'qamatz', { dagesh: true }), x.r(2, 'holam'), lc('נ')], rules: ['noun.pattern_hint'] };
}

function heccec(x: Ctx): Built | null {
  if (!x.plain) return null;
  const front = 'אהע'.includes(x.L[0] as string) ? x.r(0, 'hatafSegol') : first(x);
  return {
    cells: [lc('ה', 'segol'), front, x.r(1, 'tsere'), x.r(2)],
    rules: front.vowel === 'hatafSegol' ? ['noun.pattern_hint', 'guttural.hataf'] : ['noun.pattern_hint'],
  };
}

function cacic(x: Ctx): Built | null {
  if (x.four || x.hollow || x.doubled || x.he) return null;
  return {
    cells: [x.r(0, 'qamatz'), x.r(1, 'hiriq'), lc('י'), x.r(2)],
    plural: withIm([x.r(0, 'shva'), x.r(1, 'hiriq'), lc('י'), x.r(2)]),
    rules: ['noun.pattern_hint'],
  };
}

function cacuc(x: Ctx): Built | null {
  if (x.four || x.hollow || x.doubled) return null;
  if (x.he) return { cells: [x.r(0, 'qamatz'), x.r(1, 'kubbutz'), lc('י')], rules: ['noun.pattern_hint', 'final_he.ending'] };
  return {
    cells: [x.r(0, 'qamatz'), x.r(1, 'kubbutz'), x.r(2)],
    plural: withIm([x.r(0, 'shva'), x.r(1, 'kubbutz'), x.r(2)]),
    rules: ['noun.pattern_hint'],
  };
}

const BUILDERS: Readonly<Record<string, (x: Ctx) => Built | null>> = {
  'paal.action': paalAction,
  'nifal.action': nifalAction,
  'piel.action': pielAction,
  'hifil.action': hifilAction,
  'hitpael.action': hitpaelAction,
  segolate,
  'cocec.measure': cocecMeasure,
  profession,
  'cocec.doer': cocecDoer,
  caccan,
  miccac,
  miccaca,
  maccec,
  maccecah,
  maccecet,
  illness,
  ticcocet,
  cicacon,
  heccec,
  cacic,
  cacuc,
};

// ---------------------------------------------------------------- the entry point

interface Computed {
  candidates: NounCandidate[];
  notBuilt: NounPattern[];
}

function compute(bare: string, f: Resolved): Computed {
  const x = makeCtx(bare, f);
  const candidates: NounCandidate[] = [];
  const notBuilt: NounPattern[] = [];
  for (const pattern of NOUN_PATTERNS) {
    const built = (BUILDERS[pattern.id] as (c: Ctx) => Built | null)(x);
    if (!built) {
      notBuilt.push(pattern);
      continue;
    }
    const spelled = spellCells(splitVav(built.cells));
    const rules = [...built.rules];
    for (const r of spelled.rules) if (!rules.includes(r)) rules.push(r);
    const candidate: NounCandidate = { root: bare, pattern, singular: renderCells(spelled.cells), rules };
    const known = KNOWN_PLURALS[candidate.singular];
    if (known) candidate.plural = known.normalize('NFC');
    else if (built.plural) candidate.plural = renderCells(spellCells(splitVav(built.plural)).cells);
    candidates.push(candidate);
  }
  return { candidates, notBuilt };
}

const key = (c: Computed): string =>
  [...c.candidates.map((n) => `${n.pattern.id}=${n.singular}|${n.plural ?? ''}`), ...c.notBuilt.map((p) => `!${p.id}`)].join(';');

const NOUN_FACT_NAMES = ['sin', 'firstLetter', 'middleVowel', 'intensive', 'lengthens'] as const;
const ALTERNATIVES: Readonly<Record<string, readonly unknown[]>> = {
  firstLetter: ['drops', 'stays', 'merges'],
  middleVowel: ['u', 'i', 'o'],
  intensive: ['doubled', 'polel', 'vav'],
  lengthens: [false, true],
};

/** The facts of the built-in verbs of a root, in any binyan; the first entry that has a fact wins. */
function builtInFacts(bare: string): NounFacts {
  const out: NounFacts = {};
  for (const v of VERB_FACTS) {
    if (v.root !== bare) continue;
    for (const name of NOUN_FACT_NAMES) {
      if (name === 'sin') continue;
      if (v[name] !== undefined && out[name] === undefined) (out as Record<string, unknown>)[name] = v[name];
    }
  }
  const sin = builtInSin(bare);
  if (sin) out.sin = sin;
  return out;
}

/** Plurals that the shape of the noun does not give. */
const KNOWN_PLURALS: Readonly<Record<string, string>> = { ['מִקְרָא'.normalize('NFC')]: 'מִקְרָאוֹת' };

/**
 * Builds every noun, adjective and action noun the engine knows for a root. Facts come from `facts`,
 * then the built-in verbs of the root, then `defaultFacts`. Candidates come in the order action nouns,
 * nouns, adjectives; a pattern with no stated rule for the root goes to `notBuilt`. A bad root gives
 * two empty lists. Never throws.
 */
export function buildNouns(root: string, facts?: NounFacts): NounResult {
  const empty: NounResult = { candidates: [], notBuilt: [], guessed: [] };
  try {
    const bare = parseRoot(root);
    if (bare === null) return empty;
    const d = defaultFacts(bare, 'paal');
    const known = builtInFacts(bare);
    const given: NounFacts = {};
    for (const name of NOUN_FACT_NAMES) {
      if (facts?.[name] !== undefined) (given as Record<string, unknown>)[name] = facts[name];
    }
    const merged = { ...known, ...given };
    const resolved: Resolved = {
      sin: merged.sin ?? d.sin ?? [],
      firstLetter: merged.firstLetter ?? d.firstLetter ?? 'stays',
      middleVowel: merged.middleVowel ?? d.middleVowel ?? 'u',
      intensive: merged.intensive ?? d.intensive ?? 'doubled',
      lengthens: merged.lengthens ?? d.lengthens ?? false,
    };
    const base = compute(bare, resolved);
    const baseKey = key(base);
    const guessed: FactName[] = [];
    // A built-in verb or word of the root already shows how its ש sounds.
    const sinKnown = VERB_FACTS.some((v) => v.root === bare) || findFamily(bare) !== undefined;
    for (const name of NOUN_FACT_NAMES) {
      if (merged[name] !== undefined || (name === 'sin' && sinKnown)) continue;
      let variants: Partial<Resolved>[];
      if (name === 'sin') {
        const shin = Array.from(bare).flatMap((c, i) => (c === 'ש' ? [i] : []));
        variants = shin.length === 0 ? [] : [{ sin: resolved.sin.length > 0 ? [] : shin }];
      } else {
        variants = (ALTERNATIVES[name] ?? []).filter((v) => v !== resolved[name]).map((v) => ({ [name]: v }) as Partial<Resolved>);
      }
      if (variants.some((v) => key(compute(bare, { ...resolved, ...v })) !== baseKey)) guessed.push(name);
    }
    return { candidates: base.candidates, notBuilt: base.notBuilt, guessed };
  } catch {
    return empty;
  }
}
