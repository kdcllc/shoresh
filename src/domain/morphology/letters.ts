// The spelling layer of the verb engine. Pure functions; rules come from docs/HEBREW.md and the
// post-template pass (guttural repair, dagesh, furtive patah, final letters, vav).
//
// A word is a list of cells. Builders (strong.ts, and the weak-verb builders after it) put the
// templates into cells, call `spellCells`, then `renderCells`. Equal words render to equal strings.

import type { RuleId } from './types';

/** Vowel names a cell can carry. `shva` is the vowel sign sheva; the `hataf*` ones are the reduced vowels. */
export type Vowel =
  | 'shva'
  | 'hatafSegol'
  | 'hatafPatah'
  | 'hatafQamatz'
  | 'hiriq'
  | 'tsere'
  | 'segol'
  | 'patah'
  | 'qamatz'
  | 'holam'
  | 'kubbutz'
  | 'qamatzQatan';

/**
 * One letter with its marks. Cell letters are never final forms; `spellCells` makes the final forms.
 * A consonant ו with its own holam or kubbutz is passed as two cells (קִוּוּ is a ו with dagesh, then a ו with dagesh).
 */
export interface Cell {
  /** One Hebrew letter, in its regular (non-final) form. */
  letter: string;
  /** The vowel under the letter, if any. A letter with no vowel is silent or a vowel letter. */
  vowel?: Vowel;
  /** A dagesh the caller wants (doubling, or shuruk on a vav). Lene dagesh is added by the spelling pass. */
  dagesh?: boolean;
  /** The dot of a shin or sin letter. */
  dot?: 'shin' | 'sin';
  /** Keep a bgdkft letter soft even after a silent-looking shva (as in the imperative feminine of כתב). */
  soft?: boolean;
  /** Write a holam or kubbutz without a vav (the future of אכל). */
  noVav?: boolean;
  /**
   * Keep a silent shva under א, ה, ח or ע (שָׁמַעְתִּי, לָקַחְתִּי, יִהְיֶה): no hataf repair and no
   * `guttural.hataf` rule.
   * The next letter's dagesh follows the normal rule for a closed syllable; a caller can set `dagesh` itself.
   */
  keepShva?: boolean;
}

const VOWEL_MARK: Readonly<Record<Vowel, string>> = {
  shva: '\u05B0',
  hatafSegol: '\u05B1',
  hatafPatah: '\u05B2',
  hatafQamatz: '\u05B3',
  hiriq: '\u05B4',
  tsere: '\u05B5',
  segol: '\u05B6',
  patah: '\u05B7',
  qamatz: '\u05B8',
  holam: '\u05B9',
  kubbutz: '\u05BB',
  qamatzQatan: '\u05C7',
};
const MARK_VOWEL = new Map<string, Vowel>([
  ...(Object.entries(VOWEL_MARK) as [Vowel, string][]).map(([v, m]): [string, Vowel] => [m, v]),
  ['\u05BA', 'holam'],
]);
const DAGESH = '\u05BC';
const SHIN_DOT = '\u05C1';
const SIN_DOT = '\u05C2';

const FINAL_FORM: Readonly<Record<string, string>> = {
  'כ': 'ך',
  'מ': 'ם',
  'נ': 'ן',
  'פ': 'ף',
  'צ': 'ץ',
};
const TO_REGULAR: Readonly<Record<string, string>> = {
  'ך': 'כ',
  'ם': 'מ',
  'ן': 'נ',
  'ף': 'פ',
  'ץ': 'צ',
};

const BEGADKEFAT = 'בגדכפת';
const GUTTURALS = 'אהחער';
const LONG_VOWELS: readonly Vowel[] = ['qamatz', 'tsere', 'holam'];
const LENGTHENED: Readonly<Partial<Record<Vowel, Vowel>>> = { patah: 'qamatz', hiriq: 'tsere', kubbutz: 'holam' };
const FULL_OF_HATAF: Readonly<Partial<Record<Vowel, Vowel>>> = {
  hatafPatah: 'patah',
  hatafSegol: 'segol',
  hatafQamatz: 'qamatz',
};

/**
 * Reads pointed Hebrew text into cells. Final letters become regular letters. A dagesh sets `dagesh`
 * (the text cannot say whether it is lene or forte). Throws on any character that is not a Hebrew
 * letter or a mark the engine knows.
 */
export function parseCells(text: string): Cell[] {
  const cells: Cell[] = [];
  for (const ch of text.normalize('NFD')) {
    if (ch >= 'א' && ch <= 'ת') {
      cells.push({ letter: TO_REGULAR[ch] ?? ch });
      continue;
    }
    const cell = cells[cells.length - 1];
    if (!cell) throw new Error(`parseCells: mark before any letter in "${text}"`);
    const vowel = MARK_VOWEL.get(ch);
    if (vowel) cell.vowel = vowel;
    else if (ch === DAGESH) cell.dagesh = true;
    else if (ch === SHIN_DOT) cell.dot = 'shin';
    else if (ch === SIN_DOT) cell.dot = 'sin';
    else throw new Error(`parseCells: unexpected U+${ch.codePointAt(0)?.toString(16)} in "${text}"`);
  }
  return cells;
}

/** Writes cells as text: letter, vowel, dagesh, dot in one fixed order, NFC-normalised. */
export function renderCells(cells: readonly Cell[]): string {
  return cells
    .map((c) => {
      const dot = c.dot === 'shin' ? SHIN_DOT : c.dot === 'sin' ? SIN_DOT : '';
      return c.letter + (c.vowel ? VOWEL_MARK[c.vowel] : '') + (c.dagesh ? DAGESH : '') + dot;
    })
    .join('')
    .normalize('NFC');
}

/** The cells after the spelling pass and the rules that changed them. */
export interface SpellResult {
  cells: Cell[];
  /** Rule ids of the changes the pass made, in the order they were made, without repeats. */
  rules: RuleId[];
}

/** True when the vowel is long, or the cell is a vowel letter (a vav or yod with no vowel after a vowel). */
function endsLong(cells: readonly Cell[], i: number): boolean {
  const c = cells[i];
  if (!c) return false;
  if (c.vowel) return LONG_VOWELS.includes(c.vowel);
  return i >= 2 && 'יו'.includes(c.letter);
}

/**
 * The spelling pass, in this order: guttural repair, dagesh forte (kept as given),
 * dagesh lene in בגדכפת at word start and after a closed syllable, furtive patah, final letters,
 * then holam and kubbutz written with vav. Returns new cells; the input is not changed.
 */
export function spellCells(input: readonly Cell[]): SpellResult {
  const rules: RuleId[] = [];
  const note = (r: RuleId) => {
    if (!rules.includes(r)) rules.push(r);
  };
  let cells: Cell[] = input.map((c) => ({ ...c }));
  const last = cells.length - 1;

  // 1. Guttural repair.
  cells.forEach((c, i) => {
    if (c.dagesh && GUTTURALS.includes(c.letter)) {
      delete c.dagesh;
      note('guttural.no_double');
      const prev = cells[i - 1];
      const longer = prev?.vowel ? LENGTHENED[prev.vowel] : undefined;
      if (prev && longer && 'אר'.includes(c.letter)) prev.vowel = longer;
    }
    if (c.vowel === 'shva' && !c.keepShva && i !== last && 'אהחע'.includes(c.letter)) {
      c.vowel = 'hatafPatah';
      note('guttural.hataf');
    }
  });
  cells.forEach((c, i) => {
    const full = c.vowel ? FULL_OF_HATAF[c.vowel] : undefined;
    if (full && cells[i + 1]?.vowel === 'shva') {
      c.vowel = full;
      note('guttural.hataf');
    }
  });

  // 2-3. Shva classification: vocal at word start, under a doubled letter, after a long vowel, after
  // another silent shva, and under the first of two identical letters; otherwise silent.
  const vocal: boolean[] = [];
  cells.forEach((c, i) => {
    if (c.vowel !== 'shva') {
      vocal.push(false);
      return;
    }
    const prev = cells[i - 1];
    vocal.push(
      i === 0 ||
        !!c.dagesh ||
        endsLong(cells, i - 1) ||
        (prev?.vowel === 'shva' && !vocal[i - 1]) ||
        cells[i + 1]?.letter === c.letter,
    );
  });

  // 5. Dagesh lene in בגדכפת at word start and after a silent shva.
  cells.forEach((c, i) => {
    if (c.dagesh || !BEGADKEFAT.includes(c.letter)) return;
    if (i === last && 'כפ'.includes(c.letter) && (!c.vowel || c.vowel === 'shva')) return;
    const afterClosed = i > 0 && cells[i - 1]?.vowel === 'shva' && !vocal[i - 1];
    if (i !== 0 && !afterClosed) return;
    if (c.soft) {
      if (afterClosed && 'בכפ'.includes(c.letter)) note('dagesh.soft');
      return;
    }
    c.dagesh = true;
    if (afterClosed && 'בכפ'.includes(c.letter)) note('dagesh.after_closed');
  });

  // 6. Furtive patah under a word-final ח or ע after a vowel that is not a.
  const end = cells[last];
  const before = cells[last - 1];
  if (end && !end.vowel && 'חע'.includes(end.letter) && last > 0) {
    const bv = before?.vowel;
    if (bv !== 'patah' && bv !== 'qamatz' && bv !== 'shva') {
      end.vowel = 'patah';
      note('furtive_patah');
    }
  }

  // 8. Holam and kubbutz written with vav.
  const spelled: Cell[] = [];
  for (const c of cells) {
    if ((c.vowel === 'holam' || c.vowel === 'kubbutz') && c.letter !== 'ו') {
      if (c.noVav) {
        note('spelling.no_vav');
        spelled.push(c);
        continue;
      }
      const { vowel, ...rest } = c;
      spelled.push(rest);
      spelled.push(vowel === 'holam' ? { letter: 'ו', vowel: 'holam' } : { letter: 'ו', dagesh: true });
    } else {
      spelled.push(c);
    }
  }
  cells = spelled;

  const tail = cells[cells.length - 1];
  // 7. Final letters. Done after step 8 so that a letter followed by its own vav is not word-final.
  if (tail?.letter === 'כ' && !tail.vowel) tail.vowel = 'shva';
  if (tail && FINAL_FORM[tail.letter]) tail.letter = FINAL_FORM[tail.letter] as string;
  return { cells, rules };
}

/** Spells cells and renders them. */
export function spell(cells: readonly Cell[]): string {
  return renderCells(spellCells(cells).cells);
}

/**
 * Joins an ending to a stem. When the stem's last letter is נ or ת and the ending starts with the same
 * letter, the two become one letter with dagesh forte and the stem letter's shva goes (הִזְמַנּוּ,
 * שָׁבַתִּי, תַּזְמֵנָּה). Used for every binyan and every root class that ends in נ or ת.
 */
export function joinEnding(stem: readonly Cell[], tail: readonly Cell[]): Cell[] {
  const last = stem[stem.length - 1];
  const first = tail[0];
  if (last && first && last.letter === first.letter && 'נת'.includes(last.letter)) {
    return [...stem.slice(0, -1).map((c) => ({ ...c })), { ...first, dagesh: true }, ...tail.slice(1).map((c) => ({ ...c }))];
  }
  return [...stem.map((c) => ({ ...c })), ...tail.map((c) => ({ ...c }))];
}
