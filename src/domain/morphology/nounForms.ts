// The construct ("book of") and possessive ("my book") forms of a noun. Pure functions.
//
// A noun has a few stems, and every form is one stem and a fixed ending. The shape of the noun gives
// the stems; nouns the shapes get wrong are in `STORED`. A shape with no rule gives no form.

import type { Gender } from '../types';
import { parseCells, renderCells, spellCells, type Cell, type Vowel } from './letters';
import { plainSpelling } from './plainSpelling';
import type { RuleId } from './types';

/** The owners a possessive ending can name, in display order. */
export const NOUN_OWNERS = ['1s', '2ms', '2fs', '3ms', '3fs', '1p', '2mp', '2fp', '3mp', '3fp'] as const;
export type NounOwner = (typeof NOUN_OWNERS)[number];

/** `s`: of the singular noun, `p`: of the plural noun; `construct`, or the owner named by the ending. */
export type NounFormSlot = `${'s' | 'p'}.${'construct' | NounOwner}`;

/** Every slot in display order: the singular noun's construct and owners, then the plural noun's. */
export const NOUN_FORM_SLOTS: readonly NounFormSlot[] = (['s', 'p'] as const).flatMap((n) =>
  (['construct', ...NOUN_OWNERS] as const).map((o): NounFormSlot => `${n}.${o}`),
);

export interface NounForm {
  hebrew: string;
  /** The everyday spelling, without niqqud. */
  plain: string;
  /** The rules that shaped it; never empty. */
  rules: [RuleId, ...RuleId[]];
}

export interface NounToInflect {
  /** The pointed noun, singular (or plural for a noun that has only a plural). */
  hebrew: string;
  gender: Gender;
  /** The pointed plural, when the caller knows it. */
  plural?: string;
}

export interface NounForms {
  /** The pointed plural behind the `p.` slots, when there is one. */
  plural?: string;
  /** A slot the noun lacks is absent. */
  forms: Partial<Record<NounFormSlot, NounForm>>;
}

// ---------------------------------------------------------------- stems

type PluralEnding = 'im' | 'ot';

/** The stems of a noun. A stem before an ending has no vowel under its last letter. */
interface Stems {
  /** The whole singular construct. */
  construct?: Cell[];
  /** Before the endings of the singular noun; `your` before ־ְךָ and `heavy` before ־ְכֶם when they differ. */
  light?: Cell[];
  your?: Cell[];
  heavy?: Cell[];
  /** Before the plural ending, and before the plural endings of the owners. */
  plural?: Cell[];
  pluralHeavy?: Cell[];
  /** The heavy plural stem differs, and the noun does not tell how: those forms are left out. */
  heavyUnknown?: boolean;
  ending: PluralEnding;
}

const GUTTURALS = 'אהחע';

const copy = (cells: readonly Cell[]): Cell[] => cells.map((c) => ({ ...c }));

/** A copy with other vowels at the given places (from the end when negative); undefined removes the vowel. */
function withVowels(cells: readonly Cell[], changes: Readonly<Record<number, Vowel | undefined>>): Cell[] {
  const out = copy(cells);
  for (const [at, vowel] of Object.entries(changes)) {
    const cell = out.at(Number(at));
    if (!cell) continue;
    if (vowel === undefined) delete cell.vowel;
    else cell.vowel = vowel;
  }
  return out;
}

/** A ו that only writes the vowel "o" or "u". */
const isVowelVav = (c: Cell | undefined): boolean => c?.letter === 'ו' && (c.vowel === 'holam' || (c.dagesh === true && c.vowel === undefined));

/** Reads a noun without the marks that only the end of a word has: a furtive patah and the shva of ך. */
function readNoun(hebrew: string): Cell[] {
  const cells = parseCells(hebrew);
  const last = cells[cells.length - 1];
  if (last && ((last.vowel === 'patah' && 'חעה'.includes(last.letter)) || (last.vowel === 'shva' && last.letter === 'כ'))) delete last.vowel;
  // A shva the noun itself has under a throat letter stays in every form (מַחְשֵׁב, מַחְשְׁבִי).
  for (const cell of cells) if (cell.vowel === 'shva' && GUTTURALS.includes(cell.letter)) cell.keepShva = true;
  // Letters inside the noun keep the sound they have (the soft ד of רַקְדָן); the last one can change (מַלְכִּי).
  for (const cell of cells.slice(1, -1)) if (!cell.dagesh) cell.soft = true;
  return cells;
}

/** A first qamatz in an open syllable is said very short once the stress moves away (דָּבָר, דְּבַר). */
function shortenFirst(cells: readonly Cell[]): Cell[] {
  const [a, b, c] = cells;
  if (cells.length < 3 || a?.vowel !== 'qamatz' || !b || b.dagesh || b.vowel === 'shva') return copy(cells);
  if (b.vowel === undefined && !isVowelVav(c)) return copy(cells);
  return withVowels(cells, { 0: 'shva' });
}

/** Keeps the shva of a throat letter silent (מִשְׁפַּחְתִּי, רָחְבִּי). */
function closed(cells: Cell[], at: number): Cell[] {
  const cell = cells.at(at);
  if (cell) cell.keepShva = true;
  return cells;
}

/** Before ־ֵי the last letter stays soft, also after a shva (מַלְכֵי, מִכְתְּבֵי). */
function softEnd(cells: readonly Cell[]): Cell[] {
  const out = copy(cells);
  (out[out.length - 1] as Cell).soft = true;
  return out;
}

function feminineInHe(cells: readonly Cell[]): Stems | null {
  const base = cells.slice(0, -1);
  // מִרְפָּאָה: a silent א before the ending has no rule here.
  if (base[0]?.letter === 'מ' && base[2]?.vowel === 'qamatz' && base[3]?.letter === 'א') return null;
  // מַחְשָׁבָה, מִשְׁפָּחָה: before another noun and the endings it behaves like מַחְבֶּרֶת.
  if (base.length === 4 && base[0]?.letter === 'מ' && (base[1]?.vowel === 'shva' || base[1]?.vowel === 'hatafPatah') && base[2]?.vowel === 'qamatz') {
    const a = 'חע'.includes(base[3]?.letter ?? '') ? 'patah' : 'segol';
    const light: Cell[] = [...closed(withVowels(base, { [-2]: 'patah', [-1]: 'shva' }), -1), { letter: 'ת' }];
    return {
      construct: [...withVowels(base, { [-2]: a, [-1]: a }), { letter: 'ת' }],
      light,
      plural: withVowels(base, { [-1]: undefined }),
      pluralHeavy: softEnd(withVowels(base, { [-2]: 'shva', [-1]: undefined })),
      ending: 'ot',
    };
  }
  const tav: Cell = { letter: 'ת' };
  // מַצְלֵמָה: the "e" goes before an ending.
  if (base.length === 4 && base[0]?.letter === 'מ' && base[1]?.vowel === 'shva' && base[2]?.vowel === 'tsere') {
    const short = withVowels(base, { [-2]: 'shva' });
    return {
      construct: [...withVowels(base, { [-1]: 'patah' }), tav],
      light: [...short, tav],
      heavy: [...withVowels(short, { [-1]: 'patah' }), tav],
      plural: withVowels(base, { [-1]: undefined }),
      pluralHeavy: withVowels(short, { [-1]: undefined }),
      ending: 'ot',
    };
  }
  const out: Stems = {
    construct: [...withVowels(base, { [-1]: 'patah' }), tav],
    light: [...copy(base), tav],
    heavy: [...withVowels(base, { [-1]: 'patah' }), tav],
    ending: 'ot',
    plural: withVowels(base, { [-1]: undefined }),
  };
  // אַהֲבָה, שִׂמְחָה: the plural opens up (אֲהָבוֹת), and its other forms do not.
  const [a, b] = base;
  if (base.length === 3 && a?.vowel && ['hiriq', 'segol', 'patah'].includes(a.vowel) && (b?.vowel === 'shva' || b?.vowel?.startsWith('hataf')) && !b.dagesh) {
    out.pluralHeavy = out.plural;
    out.plural = withVowels(base, { 0: 'shva', 1: 'qamatz', [-1]: undefined });
  }
  return out;
}

function inSegolHe(cells: readonly Cell[]): Stems {
  const stem = withVowels(cells.slice(0, -1), { [-1]: undefined });
  return { construct: withVowels(cells, { [-2]: 'tsere' }), light: stem, plural: stem, ending: 'im' };
}

function inUt(cells: readonly Cell[]): Stems {
  return {
    construct: copy(cells),
    light: copy(cells),
    plural: [...copy(cells.slice(0, -1)), { letter: 'י', dagesh: true }],
    ending: 'ot',
  };
}

/** מִסְגֶּרֶת, מַחְבֶּרֶת, כְּתוֹבֶת: a feminine ־ֶת. */
function inSegolTav(cells: readonly Cell[]): Stems | null {
  const before = cells[cells.length - 3];
  if (isVowelVav(before)) {
    const head = cells.slice(0, -3);
    const pluralStem = withVowels(cells.slice(0, -1), { [-1]: undefined });
    return {
      construct: copy(cells),
      light: [...withVowels(head, { [-1]: 'qamatzQatan' }), ...withVowels(cells.slice(-2), { 0: 'shva' })],
      plural: pluralStem,
      ending: 'ot',
    };
  }
  if (before?.vowel !== 'segol' && before?.vowel !== 'patah') return null;
  const stem = cells.slice(0, -1);
  return {
    construct: copy(cells),
    light: withVowels(cells, { [-3]: 'patah', [-2]: 'shva' }),
    plural: withVowels(stem, { [-2]: 'qamatz', [-1]: undefined }),
    pluralHeavy: withVowels(stem, { [-2]: 'shva', [-1]: undefined }),
    ending: 'ot',
  };
}

/** The first vowel of סִפְרִי, מַלְכִּי, חֶדְרִי cannot be told from the noun, so it is listed. */
const SHORT_VOWEL: Readonly<Record<string, Vowel>> = {
  סֵפֶר: 'hiriq', סֶגֶר: 'hiriq', פֶּתַח: 'hiriq', גֶּשֶׁם: 'hiriq', זֶרַע: 'patah',
  יֶלֶד: 'patah', מֶלֶךְ: 'patah', דֶּרֶךְ: 'patah', כֶּלֶב: 'patah',
};

/** סֵפֶר, אוֹכֶל: stress on the first syllable. */
function segolate(cells: readonly Cell[], hebrew: string): Stems {
  const o = isVowelVav(cells[1]);
  const letters = o ? [cells[0] as Cell, ...cells.slice(2)] : cells;
  const middle = letters[1]?.letter ?? '';
  const guttural = GUTTURALS.includes(letters[0]?.letter ?? '');
  const plural = withVowels(letters, { 0: o && guttural ? 'hatafQamatz' : 'shva', 1: 'qamatz' });
  const short = o ? 'qamatzQatan' : SHORT.get(hebrew);
  if (!short) return { construct: copy(cells), plural, heavyUnknown: true, ending: 'im' };
  // רָחְבִּי keeps the shva, רָחֳבֵי and נָעֳרִי echo the "o".
  const echo: Vowel = o && GUTTURALS.includes(middle) ? 'hatafQamatz' : 'shva';
  const light = closed(withVowels(letters, { 0: short, 1: middle === 'ח' ? 'shva' : echo }), 1);
  return { construct: copy(cells), light, plural, pluralHeavy: softEnd(withVowels(letters, { 0: short, 1: echo })), ending: 'im' };
}

/** מִכְתָּב, דָּבָר: a last syllable with qamatz. */
function inQamatz(cells: readonly Cell[]): Stems {
  const light = shortenFirst(cells);
  const [a, b] = cells;
  const short = withVowels(light, { [-2]: 'patah' });
  if (cells[cells.length - 1]?.letter === 'א') return { construct: light, light, heavy: short, plural: light, ending: 'im' };
  // A person's trade keeps its "a" (כַּתָּב, צַיָּר, נֶהָג); a first מ is a prefix, not a trade (מַסָּע).
  if (cells.length === 3 && a?.letter !== 'מ' && (a?.vowel === 'patah' || a?.vowel === 'segol') && b?.vowel === 'qamatz')
    return { construct: short, light, heavy: short, plural: light, ending: 'im' };
  // So does one in ־ָן (רַקְדָן, שַׁתְיָן).
  if (cells.length === 4 && a?.vowel === 'patah' && b?.vowel === 'shva' && cells[3]?.letter === 'נ')
    return { construct: short, light, heavy: short, plural: light, ending: 'im' };
  const pluralHeavy = softEnd(withVowels(light, { [-2]: 'shva' }));
  if (cells.length === 3 && (light[0]?.vowel === 'shva' || light[0]?.vowel?.startsWith('hataf')))
    (pluralHeavy[0] as Cell).vowel = GUTTURALS.includes(a?.letter ?? '') ? 'patah' : 'hiriq';
  return { construct: short, light, heavy: short, plural: light, pluralHeavy, ending: 'im' };
}

/** שׁוֹמֵר, מַחְשֵׁב: a last syllable with tsere. */
function inTsere(cells: readonly Cell[]): Stems {
  const consonants = cells.filter((c) => !isVowelVav(c)).length;
  if (consonants < 3) return { construct: copy(cells), light: copy(cells), plural: copy(cells), ending: 'im' };
  // הֶסְכֵּם keeps its "e".
  if (cells[0]?.letter === 'ה' && cells[0].vowel === 'segol') return { construct: copy(cells), light: copy(cells), plural: copy(cells), ending: 'im' };
  const light = withVowels(cells, { [-2]: 'shva' });
  const last = cells[cells.length - 1]?.letter ?? '';
  const your = withVowels(cells, { [-2]: GUTTURALS.includes(last) || GUTTURALS.includes(cells[cells.length - 2]?.letter ?? '') ? 'patah' : 'segol' });
  return { construct: copy(cells), light, your, heavy: your, plural: light, ending: 'im' };
}

/** תַּלְמִיד, חֶשְׁבּוֹן, פָּקִיד: a last vowel that never changes. */
function unchanging(cells: readonly Cell[]): Stems {
  let stem = shortenFirst(cells);
  // זִכָּרוֹן: the middle letter loses its "a" and its doubling in every form (זִכְרוֹן).
  const [a, b] = cells;
  if (cells.length === 5 && a?.vowel === 'hiriq' && b?.vowel === 'qamatz' && b.dagesh && cells[4]?.letter === 'נ') {
    stem = withVowels(cells, { 1: 'shva' });
    const middle = stem[1] as Cell;
    delete middle.dagesh;
    middle.soft = true;
  }
  const inOn = cells[cells.length - 1]?.letter === 'נ' && cells[cells.length - 2]?.vowel === 'holam';
  return { construct: stem, light: stem, plural: stem, ending: inOn ? 'ot' : 'im' };
}

function stemsOf(cells: readonly Cell[], noun: NounToInflect): Stems | null {
  const n = cells.length;
  const last = cells[n - 1];
  const before = cells[n - 2];
  if (!last || !before || last.vowel) return null;
  if (last.letter === 'ה') {
    if (before.vowel === 'qamatz') return feminineInHe(cells);
    if (before.vowel === 'segol') return inSegolHe(cells);
    return null;
  }
  if (last.letter === 'ת' && noun.gender === 'feminine') {
    if (isVowelVav(before) && before.vowel !== 'holam') return inUt(cells);
    if (n > 3 && (before.vowel === 'segol' || before.vowel === 'patah')) return inSegolTav(cells);
    return null;
  }
  if (noun.gender === 'feminine') return null;
  const consonants = cells.filter((c) => !isVowelVav(c)).length;
  if (before.vowel === 'segol' || before.vowel === 'patah') {
    const first = cells[0]?.vowel;
    if (consonants === 3 && !before.dagesh && (first === 'segol' || first === 'tsere' || isVowelVav(cells[1]))) return segolate(cells, noun.hebrew);
    return null;
  }
  if (before.vowel === 'qamatz') return inQamatz(cells);
  if (before.vowel === 'tsere') return inTsere(cells);
  if (isVowelVav(before) || (before.letter === 'י' && !before.vowel && cells[n - 3]?.vowel === 'hiriq')) return unchanging(cells);
  return null;
}

// ---------------------------------------------------------------- nouns the shapes get wrong

/** Stems written out; each replaces the one the shape gives. `null` removes it. */
interface StoredStems {
  construct?: string;
  light?: string;
  your?: string;
  heavy?: string;
  plural?: string | null;
  pluralHeavy?: string;
  ending?: PluralEnding;
}

const STORED: Readonly<Record<string, StoredStems>> = {
  מַתָּנָה: { construct: 'מַתְּנַת', light: 'מַתְּנָת', heavy: 'מַתְּנַת', pluralHeavy: 'מַתְּנ' },
  מַרְאָה: { plural: 'מַרְא' },
  מַרְאֶה: { ending: 'ot' },
  מִקְרָא: { plural: 'מִקְרָא', pluralHeavy: 'מִקְרְא', ending: 'ot' },
  מַפְתֵּחַ: { ending: 'ot' },
  רָצוֹן: { ending: 'ot' },
  שָׁלוֹם: { ending: 'ot' },
  מַזְלֵג: { ending: 'ot' },
  קוֹדֶשׁ: { plural: 'קֳדָשׁ', pluralHeavy: 'ק\u05C7דְשׁ' },
  שׁוֹרֶשׁ: { plural: 'שֳׁרָשׁ', pluralHeavy: 'שׁ\u05C7רְשׁ' },
  שְׁתִיָּה: { plural: null },
  שְׁאֵלוֹן: { ending: 'im' },
  עֶזְרָה: { plural: null },
  בַּנַּאי: { construct: 'בַּנַּאי', light: 'בַּנָּא', heavy: 'בַּנַּאי', plural: 'בַּנָּא' },
  יוֹפִי: { construct: 'יוֹפִי', light: 'י\u05C7פְי', plural: null },
  מֵידָע: { plural: null },
  טוּב: { plural: null },
};

const nfc = (s: string): string => s.normalize('NFC');
const SHORT = new Map(Object.entries(SHORT_VOWEL).map(([k, v]) => [nfc(k), v]));
const STORED_BY_NOUN = new Map(Object.entries(STORED).map(([k, v]) => [nfc(k), v]));

// ---------------------------------------------------------------- endings

const c = (letter: string, vowel?: Vowel, extra: Partial<Cell> = {}): Cell => ({ letter, ...(vowel ? { vowel } : {}), ...extra });

/** The vowel under the stem's last letter and the letters after it. */
type Ending = readonly [Vowel, ...Cell[]];

const SINGULAR_ENDINGS: Readonly<Record<NounOwner, Ending>> = {
  '1s': ['hiriq', c('י')],
  '2ms': ['shva', c('כ', 'qamatz', { soft: true })],
  '2fs': ['tsere', c('כ')],
  '3ms': ['holam'],
  '3fs': ['qamatz', c('ה')],
  '1p': ['tsere', c('נ'), c('ו', undefined, { dagesh: true })],
  '2mp': ['shva', c('כ', 'segol', { soft: true }), c('מ')],
  '2fp': ['shva', c('כ', 'segol', { soft: true }), c('נ')],
  '3mp': ['qamatz', c('מ')],
  '3fp': ['qamatz', c('נ')],
};
const PLURAL_ENDINGS: Readonly<Record<NounOwner, Ending>> = {
  '1s': ['patah', c('י')],
  '2ms': ['segol', c('י'), c('כ', 'qamatz', { soft: true })],
  '2fs': ['patah', c('י', 'hiriq'), c('כ')],
  '3ms': ['qamatz', c('י'), c('ו')],
  '3fs': ['segol', c('י'), c('ה', 'qamatz')],
  '1p': ['tsere', c('י'), c('נ'), c('ו', undefined, { dagesh: true })],
  '2mp': ['tsere', c('י'), c('כ', 'segol', { soft: true }), c('מ')],
  '2fp': ['tsere', c('י'), c('כ', 'segol', { soft: true }), c('נ')],
  '3mp': ['tsere', c('י'), c('ה', 'segol'), c('מ')],
  '3fp': ['tsere', c('י'), c('ה', 'segol'), c('נ')],
};
const HEAVY: readonly NounOwner[] = ['2mp', '2fp', '3mp', '3fp'];

function attach(stem: readonly Cell[], [vowel, ...rest]: Ending): Cell[] {
  const out = copy(stem);
  (out[out.length - 1] as Cell).vowel = vowel;
  return [...out, ...copy(rest)];
}

/** Spells a form. `heard` puts the dot in the last ה of "her", which the spelling pass takes for a doubled letter. */
function write(cells: readonly Cell[], heard = false): { hebrew: string; plain: string; hataf: boolean } {
  const spelled = spellCells(cells);
  const last = spelled.cells[spelled.cells.length - 1];
  if (heard && last) last.dagesh = true;
  // Before the short "o" loses its own sign: it is written with ו without niqqud (כתובתי).
  const plain = plainSpelling(renderCells(spelled.cells));
  // The short "o" is written with the ordinary qamatz, as everywhere in the app.
  for (const cell of spelled.cells) if (cell.vowel === 'qamatzQatan') cell.vowel = 'qamatz';
  return { hebrew: renderCells(spelled.cells), plain, hataf: spelled.rules.includes('guttural.hataf') };
}

/** The vowels before the last letter, to see whether a stem still sounds like the noun. */
const inner = (cells: readonly Cell[]): string =>
  cells
    .slice(0, -1)
    .map((x) => (isVowelVav(x) ? (x.vowel === 'holam' ? 'o' : 'u') : `${x.letter}${x.vowel ?? ''}`))
    .join('');

// ---------------------------------------------------------------- the entry points

function build(noun: NounToInflect): NounForms | null {
  const hebrew = nfc(noun.hebrew);
  const cells = readNoun(hebrew);
  const pluralOnly = cells.length > 3 && /\u05B4ים$/.test(hebrew.normalize('NFD')) && (noun.plural === undefined || nfc(noun.plural) === hebrew);
  const stored = STORED_BY_NOUN.get(hebrew);
  let stems: Stems | null;
  if (pluralOnly) {
    stems = { plural: withVowels(cells.slice(0, -2), { [-1]: undefined }), ending: 'im' };
  } else {
    stems = stemsOf(cells, { ...noun, hebrew });
    if (!stems && stored) stems = { ending: 'im' };
  }
  if (!stems) return null;
  if (stored) {
    for (const name of ['construct', 'light', 'your', 'heavy', 'plural', 'pluralHeavy'] as const) {
      const text = stored[name];
      if (text === null) delete stems[name];
      else if (text !== undefined) stems[name] = parseCells(text);
    }
    if (stored.plural !== undefined && stored.pluralHeavy === undefined) delete stems.pluralHeavy;
    if (stored.ending) stems.ending = stored.ending;
  }

  const own = inner(cells);
  const feminine = cells[cells.length - 1]?.letter === 'ה' && cells[cells.length - 2]?.vowel === 'qamatz' && !pluralOnly;
  const forms: NounForms['forms'] = {};
  // זִכָּרוֹן is written with י, and so are its forms that lose the dot (זיכרון, זיכרונות).
  const firstI = cells[0]?.vowel === 'hiriq' && cells[1]?.dagesh === true && cells[1].letter !== 'י';
  const put = (slot: NounFormSlot, form: Cell[], stem: readonly Cell[], rules: [RuleId, ...RuleId[]], compare: string, heard = false) => {
    const { hebrew: text, plain: written, hataf } = write(form, heard);
    const plain = firstI && form[0]?.vowel === 'hiriq' && written[1] !== 'י' ? `${written.slice(0, 1)}י${written.slice(1)}` : written;
    if (inner(stem) !== compare) rules.push('noun.vowels_change');
    if (hataf) rules.push('guttural.hataf');
    if (stored) rules.push('noun.form_stored');
    // "My books" and "your (f.) books" are written with two י, so they differ from "books of" and "your (m.) book".
    const doubled = slot === 'p.1s' ? `${plain}י` : slot === 'p.2fs' ? plain.replace(/ך$/, 'יך') : plain;
    forms[slot] = { hebrew: text, plain: doubled, rules };
  };

  if (stems.construct) {
    // The ת in place of a final ה is a letter of its own, so the vowels before it are compared.
    const same = feminine ? inner([...withVowels(cells.slice(0, -1), { [-1]: 'patah' }), { letter: 'ת' }]) : own;
    put('s.construct', stems.construct, stems.construct, ['noun.construct', ...(feminine ? (['noun.construct_t'] as const) : [])], same);
  }
  if (stems.light) {
    for (const owner of NOUN_OWNERS) {
      const stem = (owner === '2ms' ? stems.your : owner === '2mp' || owner === '2fp' ? stems.heavy : undefined) ?? stems.light;
      const ending = SINGULAR_ENDINGS[owner];
      const same = feminine ? inner([...cells.slice(0, -1), { letter: 'ת' }]) : cells[cells.length - 1]?.letter === 'ה' ? inner(cells.slice(0, -1)) : own;
      put(`s.${owner}`, attach(stem, ending), stem, ['noun.owner', ...(feminine ? (['noun.construct_t'] as const) : [])], same, owner === '3fs');
    }
  }

  if (!stems.plural) return Object.keys(forms).length > 0 ? { forms } : null;
  const im = stems.ending === 'im';
  const pluralText = write(im ? attach(stems.plural, ['hiriq', c('י'), c('מ')]) : attach(stems.plural, ['holam', c('ת')])).hebrew;
  // A plural the caller knows and the rules do not give means the rules are wrong for this noun.
  if (noun.plural !== undefined && nfc(noun.plural) !== pluralText) return Object.keys(forms).length > 0 ? { forms } : null;
  const heavy = stems.pluralHeavy ?? stems.plural;
  const ot = (stem: readonly Cell[]): Cell[] => attach(stem, ['holam', c('ת')]);
  if (!stems.heavyUnknown) put('p.construct', im ? attach(heavy, ['tsere', c('י')]) : ot(heavy), heavy, ['noun.construct_plural'], inner(stems.plural));
  for (const owner of NOUN_OWNERS) {
    if (stems.heavyUnknown && HEAVY.includes(owner)) continue;
    const stem = im && !HEAVY.includes(owner) ? stems.plural : heavy;
    put(`p.${owner}`, attach(im ? stem : ot(stem), PLURAL_ENDINGS[owner]), stem, ['noun.owner', 'noun.owner_plural'], inner(stems.plural));
  }
  return { plural: pluralText, forms };
}

/** The forms of a noun, or null when the engine has no rule for its shape. Never throws. */
export function inflectNoun(noun: NounToInflect): NounForms | null {
  try {
    return build(noun);
  } catch {
    return null;
  }
}

const OWNER_ENGLISH: Readonly<Record<NounOwner, string>> = {
  '1s': 'my', '2ms': 'your (m.)', '2fs': 'your (f.)', '3ms': 'his', '3fs': 'her',
  '1p': 'our', '2mp': 'your (m. pl.)', '2fp': 'your (f. pl.)', '3mp': 'their (m.)', '3fp': 'their (f.)',
};
const IRREGULAR_PLURAL: Readonly<Record<string, string>> = {
  person: 'people', child: 'children', man: 'men', woman: 'women', watchman: 'watchmen', salesman: 'salesmen', foot: 'feet', tooth: 'teeth',
  eyesight: 'eyesight', handwriting: 'handwriting',
};

function pluralWord(word: string): string {
  const irregular = IRREGULAR_PLURAL[word];
  if (irregular) return irregular;
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`;
  return `${word}s`;
}

/** The English of a form, from the noun's first meaning: "my book", "their (f.) books", "book of". */
export function nounFormEnglish(slot: NounFormSlot, english: string): string {
  const [number, owner] = slot.split('.') as ['s' | 'p', 'construct' | NounOwner];
  const first = (english.replace(/\([^)]*\)/g, ' ').split(/[;,/]/).find((part) => part.trim() !== '') ?? english)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(an?|the) /i, '');
  let meaning = first;
  if (number === 'p' && !english.includes('(plural)')) {
    // "piece of news": the word before "of" takes the plural.
    const [head = first, ...rest] = first.split(/(?= of )/);
    const words = head.split(' ');
    words.push(pluralWord(words.pop() ?? ''));
    meaning = words.join(' ') + rest.join('');
  }
  return owner === 'construct' ? `${meaning} of` : `${OWNER_ENGLISH[owner]} ${meaning}`;
}
