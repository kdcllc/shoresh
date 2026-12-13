// Import parser: turns pasted text into import rows and detects the layout by
// itself. Pure functions; no React, Dexie, DOM or browser APIs.

import type { Binyan, Gender, PartOfSpeech } from './types';
import { hasHebrew } from './hebrew';
import { BINYANIM, parseRoot } from './roots';

export type ImportFormat = 'pealim-table' | 'pealim-search' | 'csv' | 'tsv' | 'lines';

export interface ImportRow {
  /** 1-based line in the input where the row starts. */
  line: number;
  hebrew: string;
  english: string;
  transliteration?: string;
  /** Bare root letters, as returned by `parseRoot`. */
  root?: string;
  partOfSpeech?: PartOfSpeech;
  gender?: Gender;
  binyan?: Binyan;
  pattern?: string;
  notes?: string;
  tags?: string[];
  /** Set when the row has no Hebrew or no English; the row is still returned. */
  problem?: string;
}

export const MAX_IMPORT_ROWS = 2000;

// ---------------------------------------------------------------------------
// Normalization and small text helpers
// ---------------------------------------------------------------------------

/** LRM (U+200E), RLM (U+200F) and BOM / zero-width no-break space (U+FEFF). */
const INVISIBLE_MARKS = /[\u200E\u200F\uFEFF]/g;
/** The speaker mark 🔊 (U+1F50A), with an optional variation selector U+FE0F. */
const SPEAKER_MARK = /\u{1F50A}\uFE0F?/gu;

function normalizeInput(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(INVISIBLE_MARKS, '').replace(SPEAKER_MARK, '');
}

/** Trims and collapses inner whitespace runs to one space. */
function cleanEnglish(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function isBlank(s: string): boolean {
  return s.trim() === '';
}

const HEBREW_LETTER_INDEX = /[\u05D0-\u05EA]/;
const LATIN_LETTER_INDEX = /\p{Script=Latin}/u;
/** Everything up to and including the last Hebrew letter or mark (U+0591–U+05C7). */
const UP_TO_LAST_HEBREW = /^[\s\S]*(?:[\u05D0-\u05EA]|[\u0591-\u05C7])/;

/**
 * Splits a Pealim word cell such as `כָּתַב katav` or `חֹדֶשׁ ~ חוֹדֶשׁ chodesh`
 * into Hebrew (from the first Hebrew letter to the last Hebrew letter or mark
 * before the first Latin letter; first spelling when joined by `~`) and the
 * trimmed Latin transliteration after it.
 */
function splitWordCell(cell: string): { hebrew: string; transliteration?: string } {
  const start = cell.search(HEBREW_LETTER_INDEX);
  if (start < 0) return { hebrew: '' };
  const rest = cell.slice(start);
  const latinAt = rest.search(LATIN_LETTER_INDEX);
  let hebrewPart = latinAt < 0 ? rest : rest.slice(0, latinAt);
  const tilde = hebrewPart.indexOf('~');
  if (tilde >= 0) hebrewPart = hebrewPart.slice(0, tilde);
  const hebrew = UP_TO_LAST_HEBREW.exec(hebrewPart)?.[0] ?? '';
  const transliteration = latinAt < 0 ? '' : rest.slice(latinAt).trim();
  return transliteration === '' ? { hebrew } : { hebrew, transliteration };
}

/**
 * Word-list and CSV/TSV Hebrew cell: split like a Pealim word cell when Latin
 * transliteration follows the Hebrew (`שָׁלוֹם shalom`); otherwise the trimmed
 * cell is kept as pasted.
 */
function splitHebrewCell(cell: string): { hebrew: string; transliteration?: string } {
  const split = splitWordCell(cell);
  return split.transliteration ? split : { hebrew: cell.trim() };
}

/** Sets `problem` when the row lacks Hebrew letters or English text. */
function finishRow(row: ImportRow): ImportRow {
  if (!hasHebrew(row.hebrew)) row.problem = 'No Hebrew';
  else if (row.english === '') row.problem = 'No English';
  return row;
}

// ---------------------------------------------------------------------------
// Part of speech, binyan, pattern and gender
// ---------------------------------------------------------------------------

interface PosInfo {
  partOfSpeech: PartOfSpeech;
  binyan?: Binyan;
  pattern?: string;
  gender?: Gender;
}

const APOSTROPHES = /['\u2019\u02BC]/g;
const GENDER_WORD = /\b(masculine|feminine)\b/i;
const NOUN_PATTERN = /([^\s,;:\u2013\u2014]+)\s+pattern\b/i;
const VERB_BINYAN = /^verb\s*[\u2013\u2014-]\s*([^\s,;]+)/;

const PART_OF_SPEECH_IDS: ReadonlyArray<PartOfSpeech> = [
  'noun',
  'verb',
  'adjective',
  'adverb',
  'preposition',
  'pronoun',
  'phrase',
  'other',
];

/** Maps a binyan name such as `pa'al`, `Pi’el` or `hitpael` to its id. */
function toBinyan(name: string): Binyan | undefined {
  const key = name.replace(APOSTROPHES, '').trim().toLowerCase();
  return BINYANIM.find((b) => b.id === key)?.id;
}

function toGender(text: string): Gender | undefined {
  const match = GENDER_WORD.exec(text)?.[1];
  if (!match) return undefined;
  return match.toLowerCase() === 'feminine' ? 'feminine' : 'masculine';
}

/** Applies the part-of-speech text rules (`Verb – pa'al`, `Noun – x pattern, feminine`, …). */
function parsePartOfSpeech(text: string): PosInfo | undefined {
  const raw = text.trim();
  if (raw === '') return undefined;
  const lower = raw.toLowerCase();
  const info: PosInfo = { partOfSpeech: 'other' };

  if (lower.startsWith('verb')) {
    info.partOfSpeech = 'verb';
    const name = VERB_BINYAN.exec(lower.replace(APOSTROPHES, ''))?.[1];
    const binyan = name ? toBinyan(name) : undefined;
    if (binyan) info.binyan = binyan;
  } else if (lower.startsWith('noun')) {
    info.partOfSpeech = 'noun';
    const pattern = NOUN_PATTERN.exec(raw)?.[1];
    if (pattern && pattern.toLowerCase() !== 'no') info.pattern = pattern;
  } else if (lower.startsWith('adjective')) {
    info.partOfSpeech = 'adjective';
  } else if (lower.startsWith('adverb')) {
    info.partOfSpeech = 'adverb';
  } else if (lower.startsWith('preposition')) {
    info.partOfSpeech = 'preposition';
  } else if (lower.startsWith('pronoun')) {
    info.partOfSpeech = 'pronoun';
  }

  const gender = toGender(raw);
  if (gender) info.gender = gender;
  return info;
}

/** CSV/TSV cell: a bare id (`noun`, `phrase`, …) or the text rules above. */
function parsePartOfSpeechCell(text: string): PosInfo | undefined {
  const lower = text.trim().toLowerCase();
  const id = PART_OF_SPEECH_IDS.find((p) => p === lower);
  return id ? { partOfSpeech: id } : parsePartOfSpeech(text);
}

function applyPos(row: ImportRow, info: PosInfo | undefined): void {
  if (!info) return;
  row.partOfSpeech = info.partOfSpeech;
  if (info.binyan) row.binyan = info.binyan;
  if (info.pattern) row.pattern = info.pattern;
  if (info.gender) row.gender = info.gender;
}

// ---------------------------------------------------------------------------
// Headers and CSV splitting
// ---------------------------------------------------------------------------

type Field =
  | 'hebrew'
  | 'english'
  | 'transliteration'
  | 'root'
  | 'partOfSpeech'
  | 'gender'
  | 'binyan'
  | 'pattern'
  | 'notes'
  | 'tags';

const HEADER_FIELDS: ReadonlyMap<string, Field> = new Map<string, Field>([
  ['hebrew', 'hebrew'],
  ['word', 'hebrew'],
  ['עברית', 'hebrew'],
  ['english', 'english'],
  ['meaning', 'english'],
  ['translation', 'english'],
  ['transliteration', 'transliteration'],
  ['root', 'root'],
  ['part of speech', 'partOfSpeech'],
  ['pos', 'partOfSpeech'],
  ['gender', 'gender'],
  ['binyan', 'binyan'],
  ['pattern', 'pattern'],
  ['notes', 'notes'],
  ['tags', 'tags'],
]);

function headerField(cell: string): Field | undefined {
  return HEADER_FIELDS.get(cell.trim().toLowerCase());
}

function isHeaderCell(cell: string): boolean {
  return headerField(cell) !== undefined;
}

const PEALIM_HEADERS = ['word', 'root', 'part of speech', 'meaning'];

function isPealimHeader(cells: string[]): boolean {
  const present = new Set(cells.map((c) => c.trim().toLowerCase()));
  return PEALIM_HEADERS.every((h) => present.has(h));
}

interface CsvRecord {
  cells: string[];
  /** 1-based line where the record starts. */
  line: number;
}

/**
 * Splits CSV text into records: commas separate cells, newlines separate
 * records, and double-quoted cells may hold commas, newlines and `""` escapes.
 */
function parseCsv(text: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = '';
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (inQuotes) {
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === '"' && isBlank(cell)) {
      inQuotes = true;
      cell = '';
    } else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n') {
      cells.push(cell);
      records.push({ cells, line: recordLine });
      cells = [];
      cell = '';
      line++;
      recordLine = line;
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  records.push({ cells, line: recordLine });
  return records;
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

function startsWithRoot(line: string): boolean {
  return line.trimStart().startsWith('Root:');
}

function startsWithPos(line: string): boolean {
  return line.trimStart().startsWith('Part of speech:');
}

function detectFormat(lines: string[]): ImportFormat {
  const nonEmpty = lines.filter((l) => !isBlank(l));
  if (nonEmpty.some((l) => isPealimHeader(l.split('\t')))) return 'pealim-table';

  const first = nonEmpty[0] ?? '';
  const firstTabCells = first.split('\t');
  const firstCsvCells = parseCsv(first)[0]?.cells ?? [];
  const tsvHeader = firstTabCells.some(isHeaderCell);
  const csvHeader = firstCsvCells.some(isHeaderCell);

  if (!tsvHeader && !csvHeader) {
    const rooted = nonEmpty.filter((l) => {
      const cells = l.split('\t');
      return cells.length >= 4 && parseRoot(cells[1] ?? '') !== null;
    }).length;
    if (rooted > 0 && rooted * 2 >= nonEmpty.length) return 'pealim-table';
  }

  if (lines.some(startsWithRoot) && lines.some(startsWithPos)) return 'pealim-search';
  if (tsvHeader) return 'tsv';
  if (csvHeader) return 'csv';
  return 'lines';
}

// ---------------------------------------------------------------------------
// Per-format parsers
// ---------------------------------------------------------------------------

function parsePealimTable(lines: string[]): ImportRow[] {
  const rows: ImportRow[] = [];
  lines.forEach((text, index) => {
    const cells = text.split('\t');
    if (cells.length < 4 || isPealimHeader(cells) || cells.every(isBlank)) return;
    const [wordCell = '', rootCell = '', posCell = '', meaningCell = ''] = cells;
    const { hebrew, transliteration } = splitWordCell(wordCell);
    const row: ImportRow = { line: index + 1, hebrew, english: cleanEnglish(meaningCell) };
    if (transliteration) row.transliteration = transliteration;
    const root = parseRoot(rootCell);
    if (root) row.root = root;
    applyPos(row, parsePartOfSpeech(posCell));
    rows.push(finishRow(row));
  });
  return rows;
}

const NOT_MEANINGS = new Set(['view full conjugation', 'view all forms']);

function parsePealimSearch(lines: string[]): ImportRow[] {
  const t = lines.map((l) => l.trim());
  const isRootLine = (i: number) => (t[i] ?? '').startsWith('Root:');
  const isPosLine = (i: number) => (t[i] ?? '').startsWith('Part of speech:');
  const isFormLabel = (i: number) => {
    const s = t[i] ?? '';
    return s !== '' && s.endsWith(':') && !isRootLine(i) && !isPosLine(i);
  };

  // A line right after a form line (the next non-empty line after a label ending in `:`).
  const afterFormLine: boolean[] = new Array<boolean>(t.length).fill(false);
  let previousWasLabel = false;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '') continue;
    afterFormLine[i] = previousWasLabel;
    previousWasLabel = isFormLabel(i);
  }

  const hebrewLineBefore = (rootIndex: number): number => {
    for (let j = rootIndex - 1; j >= 0; j--) {
      const s = t[j] ?? '';
      if (s !== '' && hasHebrew(s) && !isRootLine(j) && !isPosLine(j)) return j;
    }
    return -1;
  };

  const isMeaning = (i: number): boolean => {
    const s = t[i] ?? '';
    return (
      s !== '' &&
      !isPosLine(i) &&
      !isRootLine(i) &&
      !afterFormLine[i] &&
      !NOT_MEANINGS.has(s.toLowerCase()) &&
      !s.endsWith(':') &&
      !hasHebrew(s)
    );
  };

  const rootIndexes = t.map((_, i) => i).filter(isRootLine);
  const rows: ImportRow[] = [];

  rootIndexes.forEach((rootIndex, k) => {
    const nextRoot = rootIndexes[k + 1] ?? t.length;
    const nextHebrew = k + 1 < rootIndexes.length ? hebrewLineBefore(nextRoot) : t.length;
    const end = nextHebrew > rootIndex ? Math.min(nextHebrew, nextRoot) : nextRoot;

    const hebrewIndex = hebrewLineBefore(rootIndex);
    const { hebrew, transliteration } =
      hebrewIndex >= 0 ? splitWordCell(lines[hebrewIndex] ?? '') : { hebrew: '', transliteration: undefined };

    let posIndex = -1;
    for (let i = rootIndex + 1; i < nextRoot; i++) {
      if (isPosLine(i)) {
        posIndex = i;
        break;
      }
    }

    let english = '';
    for (let i = (posIndex >= 0 ? posIndex : rootIndex) + 1; i < end; i++) {
      if (isMeaning(i)) {
        english = cleanEnglish(t[i] ?? '');
        break;
      }
    }

    const row: ImportRow = { line: (hebrewIndex >= 0 ? hebrewIndex : rootIndex) + 1, hebrew, english };
    if (transliteration) row.transliteration = transliteration;
    const root = parseRoot((t[rootIndex] ?? '').slice('Root:'.length));
    if (root) row.root = root;
    if (posIndex >= 0) applyPos(row, parsePartOfSpeech((t[posIndex] ?? '').slice('Part of speech:'.length)));
    rows.push(finishRow(row));
  });

  return rows;
}

/** Builds a row from header-mapped cells; returns null for an all-blank record. */
function rowFromColumns(cells: string[], fields: ReadonlyMap<Field, number>, line: number): ImportRow | null {
  if (cells.every(isBlank)) return null;
  const get = (field: Field): string => {
    const index = fields.get(field);
    return index === undefined ? '' : (cells[index] ?? '');
  };

  const cell = splitHebrewCell(get('hebrew'));
  const row: ImportRow = { line, hebrew: cell.hebrew, english: cleanEnglish(get('english')) };

  const transliteration = get('transliteration').trim() || cell.transliteration;
  if (transliteration) row.transliteration = transliteration;
  const root = parseRoot(get('root'));
  if (root) row.root = root;
  applyPos(row, parsePartOfSpeechCell(get('partOfSpeech')));

  const genderText = get('gender').trim().toLowerCase();
  const gender = genderText === 'm' ? 'masculine' : genderText === 'f' ? 'feminine' : toGender(genderText);
  if (gender) row.gender = gender;
  const binyan = toBinyan(get('binyan'));
  if (binyan) row.binyan = binyan;
  const pattern = get('pattern').trim();
  if (pattern) row.pattern = pattern;
  const notes = get('notes').trim();
  if (notes) row.notes = notes;
  const tags = get('tags')
    .split(/[;|]/)
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '');
  if (tags.length > 0) row.tags = tags;

  return finishRow(row);
}

function columnFields(headerCells: string[]): Map<Field, number> {
  const fields = new Map<Field, number>();
  headerCells.forEach((cell, index) => {
    const field = headerField(cell);
    if (field && !fields.has(field)) fields.set(field, index);
  });
  return fields;
}

function parseRecords(records: CsvRecord[]): ImportRow[] {
  const headerAt = records.findIndex((r) => !r.cells.every(isBlank));
  const header = records[headerAt];
  if (!header) return [];
  const fields = columnFields(header.cells);
  const rows: ImportRow[] = [];
  for (const record of records.slice(headerAt + 1)) {
    const row = rowFromColumns(record.cells, fields, record.line);
    if (row) rows.push(row);
  }
  return rows;
}

function parseTsv(lines: string[]): ImportRow[] {
  return parseRecords(lines.map((text, index) => ({ cells: text.split('\t'), line: index + 1 })));
}

const LINE_SEPARATORS = ['\t', ' - ', ' \u2013 ', ' = ', '=', ',', ':'];

function parseLines(lines: string[]): ImportRow[] {
  const rows: ImportRow[] = [];
  lines.forEach((text, index) => {
    if (isBlank(text)) return;
    const line = index + 1;
    if (!hasHebrew(text)) {
      rows.push(finishRow({ line, hebrew: '', english: cleanEnglish(text) }));
      return;
    }
    const separator = LINE_SEPARATORS.find((s) => text.includes(s));
    let hebrewSide = text;
    let englishSide = '';
    if (separator !== undefined) {
      const at = text.indexOf(separator);
      const left = text.slice(0, at);
      const right = text.slice(at + separator.length);
      [hebrewSide, englishSide] = hasHebrew(left) ? [left, right] : [right, left];
    }
    const { hebrew, transliteration } = splitHebrewCell(hebrewSide);
    const row: ImportRow = { line, hebrew, english: cleanEnglish(englishSide) };
    if (transliteration) row.transliteration = transliteration;
    rows.push(finishRow(row));
  });
  return rows;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Parses pasted text (a Pealim dictionary table, Pealim search results, CSV or
 * TSV with a header row, or plain `hebrew - english` lines) into import rows.
 * Returns at most `MAX_IMPORT_ROWS` rows; `truncated` says whether more were cut.
 */
export function parseImport(text: string): { format: ImportFormat; rows: ImportRow[]; truncated: boolean } {
  const normalized = normalizeInput(text);
  if (isBlank(normalized)) return { format: 'lines', rows: [], truncated: false };

  const lines = normalized.split('\n');
  const format = detectFormat(lines);
  let rows: ImportRow[];
  switch (format) {
    case 'pealim-table':
      rows = parsePealimTable(lines);
      break;
    case 'pealim-search':
      rows = parsePealimSearch(lines);
      break;
    case 'tsv':
      rows = parseTsv(lines);
      break;
    case 'csv':
      rows = parseRecords(parseCsv(normalized));
      break;
    case 'lines':
      rows = parseLines(lines);
      break;
  }

  const truncated = rows.length > MAX_IMPORT_ROWS;
  return { format, rows: truncated ? rows.slice(0, MAX_IMPORT_ROWS) : rows, truncated };
}
