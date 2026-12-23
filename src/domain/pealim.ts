// Reads Pealim search pages and ranks the matches for an English or Hebrew search.
// Dependency-free on purpose (type imports only): scripts/pealim-words.ts runs it with plain Node.
// Niqqud and final-letter rules mirror src/domain/hebrew.ts and docs/HEBREW.md.
import type { PealimEntry } from './api.ts';

const MARKS = /[\u0591-\u05AF\u05B0-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g;
const FINALS = /[\u05DA\u05DD\u05DF\u05E3\u05E5]/g;
const FINAL_TO_REGULAR: Readonly<Record<string, string>> = {
  '\u05DA': '\u05DB',
  '\u05DD': '\u05DE',
  '\u05DF': '\u05E0',
  '\u05E3': '\u05E4',
  '\u05E5': '\u05E6',
};
const HEBREW_LETTER = /[\u05D0-\u05EA]/;
/** Invisible direction marks: Arabic letter mark, LRM, RLM, embeddings and overrides, isolates. */
const DIRECTION_MARKS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

function skeleton(hebrew: string): string {
  return hebrew.replace(MARKS, '').replace(FINALS, (ch) => FINAL_TO_REGULAR[ch] ?? ch);
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** True when the search contains a Hebrew letter. */
export function isHebrewQuery(word: string): boolean {
  return HEBREW_LETTER.test(word);
}

/** English: trimmed, single-spaced, lower case. Hebrew: as typed, minus direction marks and outer spaces. */
export function normalizeQuery(word: string): string {
  const clean = word.replace(DIRECTION_MARKS, '').trim();
  return isHebrewQuery(clean) ? clean : clean.toLowerCase().replace(/\s+/g, ' ');
}

/** The Pealim search address for a word (not the root link of src/domain/roots.ts). */
export function pealimLookupUrl(word: string): string {
  return `https://www.pealim.com/search/?q=${encodeURIComponent(word)}`;
}

// ---------------------------------------------------------------------------
// Search page parsing
// ---------------------------------------------------------------------------

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rlm: '\u200F', lrm: '\u200E' };

function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([\da-f]+)|#(\d+)|([a-z]+));/gi, (whole, hex, dec, name) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    if (dec) return String.fromCodePoint(Number(dec));
    return ENTITIES[String(name).toLowerCase()] ?? whole;
  });
}

/** Drops every tag, and everything after a `<` that is never closed, so no `<` is left. */
function stripTags(html: string): string {
  const [text = '', ...tags] = html.split('<');
  return text + tags.map((tag) => (tag.includes('>') ? tag.slice(tag.indexOf('>') + 1) : '')).join('');
}

function textOf(html: string): string {
  return decodeEntities(stripTags(html)).replace(/\s+/g, ' ').trim();
}

function cleanMeaning(html: string): string {
  return textOf(html).replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').replace(/\s+/g, ' ').trim();
}

const BAD_ROW = 'unexpected page layout (a row has no Hebrew or no meaning); Pealim may have changed its pages';

/** The inner HTML of the first `<tag class="name">` in `html`, up to the next closing tag; '' when absent. */
function inner(html: string, tag: 'div' | 'span', name: string): string {
  const open = `<${tag} class="${name}"`;
  const at = html.indexOf(open);
  if (at < 0) return '';
  const start = html.indexOf('>', at + open.length);
  if (start < 0) return '';
  const end = html.indexOf(`</${tag}>`, start);
  return html.slice(start + 1, end < 0 ? html.length : end);
}

/** Splits at each `<div class="name"` marker; text before the first marker is dropped. */
function splitAt(html: string, name: string): string[] {
  const marker = `<div class="${name}"`;
  const parts: string[] = [];
  let at = html.indexOf(marker);
  while (at >= 0) {
    const next = html.indexOf(marker, at + marker.length);
    parts.push(html.slice(at, next < 0 ? html.length : next));
    at = next;
  }
  return parts;
}

function formHebrew(html: string): string {
  return textOf(inner(html, 'span', 'menukad')).replace(/!/g, '').replace(DIRECTION_MARKS, '').trim();
}

function parseHebrewLayout(html: string): PealimEntry[] {
  return splitAt(html, 'verb-search-result').map((chunk) => {
    const formsAt = chunk.indexOf('<div class="verb-search-forms"');
    const head = formsAt < 0 ? chunk : chunk.slice(0, formsAt);
    const forms = formsAt < 0 ? '' : chunk.slice(formsAt);
    const hebrew = formHebrew(inner(head, 'div', 'verb-search-lemma'));
    const meaning = cleanMeaning(inner(head, 'div', 'verb-search-meaning'));
    if (hebrew === '' || meaning === '') throw new Error(BAD_ROW);
    const root = textOf(inner(head, 'div', 'verb-search-root')).replace(/^Root:\s*/i, '');
    let transliteration = '';
    for (const form of splitAt(forms, 'vf-search-result')) {
      if (formHebrew(form) === hebrew) {
        transliteration = textOf(inner(form, 'span', 'transcription'));
        break;
      }
    }
    return {
      hebrew,
      transliteration,
      root: root === '-' ? '' : root,
      partOfSpeech: textOf(inner(head, 'div', 'verb-search-binyan')).replace(/^Part of speech:\s*/i, ''),
      meaning,
    };
  });
}

function parseTableLayout(table: string): PealimEntry[] {
  const body = /<tbody[^>]*>([\s\S]*)<\/tbody>/.exec(table)?.[1] ?? '';
  return [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((row) => {
    const cells = [...(row[1] ?? '').matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((cell) => cell[1] ?? '');
    const [wordCell = '', rootCell = '', posCell = '', meaningCell = ''] = cells;
    const hebrew = textOf(/<span class="menukad">([\s\S]*?)<\/span>/.exec(wordCell)?.[1] ?? '');
    const meaning = cleanMeaning(meaningCell);
    if (hebrew === '' || meaning === '') throw new Error(BAD_ROW);
    const root = textOf(rootCell);
    return {
      hebrew,
      transliteration: textOf(/<span class="dict-transcription">([\s\S]*)<\/span>/.exec(wordCell)?.[1] ?? ''),
      root: root === '-' ? '' : root,
      partOfSpeech: textOf(posCell),
      meaning,
    };
  });
}

/** Reads the results of a search page (table or Hebrew layout); throws when the page is not laid out as expected. */
export function parseSearchPage(html: string): PealimEntry[] {
  if (html.includes('<div class="verb-search-result"')) return parseHebrewLayout(html);
  const table = /<table[^>]*\bdict-table-t\b[^>]*>([\s\S]*?)<\/table>/.exec(html)?.[1];
  if (table !== undefined) return parseTableLayout(table);
  if (/No results for/i.test(html)) return [];
  throw new Error('unexpected page layout (no results table); Pealim may have changed its pages');
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

/** Pealim's usage notes for rare or literary words; everyday words go before them. */
const UNCOMMON = /\([^)]*\b(?:rare|lit|arch|archaic|bibl|biblical|relig|obsolete|slang)\b[^)]*\)/i;

function normalizeEnglish(text: string): string {
  return text.toLowerCase().replace(/\u2019/g, "'").replace(/\s+/g, ' ').trim();
}

/** 0 is the best match; null means `word` is not one of the entry's meanings. */
function matchRank(word: string, entry: PealimEntry): number | null {
  const wanted = normalizeEnglish(word);
  const senses = normalizeEnglish(entry.meaning.replace(/\([^)]*\)/g, ' '))
    .split(/[;,]/)
    .map((sense) => sense.trim())
    .filter((sense) => sense !== '');
  let at = senses.indexOf(wanted);
  let rank = 0;
  if (at < 0) {
    // "write" also finds the verb "to write", after any noun or adjective "write".
    at = senses.indexOf(`to ${wanted}`);
    rank = 10;
  }
  if (at < 0) return null;
  if (at > 0) rank += 4;
  else if (senses.length > 1) rank += 2;
  return UNCOMMON.test(entry.meaning) ? rank + 5 : rank;
}

/**
 * English: entries with `word` as one of their meanings, best first, and the rest in Pealim's order.
 * Hebrew: every entry matches (Pealim matched an inflected form); the entry spelled like the query goes first.
 */
export function sortEntries(word: string, entries: PealimEntry[]): { matches: PealimEntry[]; others: PealimEntry[] } {
  if (isHebrewQuery(word)) {
    const wanted = skeleton(normalizeQuery(word));
    const exact = entries.filter((entry) => skeleton(entry.hebrew) === wanted);
    return { matches: [...exact, ...entries.filter((entry) => skeleton(entry.hebrew) !== wanted)], others: [] };
  }
  const ranked = entries.map((entry) => ({ entry, rank: matchRank(word, entry) }));
  return {
    matches: ranked
      .filter((r): r is { entry: PealimEntry; rank: number } => r.rank !== null)
      .sort((a, b) => a.rank - b.rank)
      .map((r) => r.entry),
    others: ranked.filter((r) => r.rank === null).map((r) => r.entry),
  };
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

/** Tab-separated text with the header names of docs/IMPORT.md, format 3. */
export function toTsv(entries: PealimEntry[]): string {
  const rows = entries.map((e) => [e.hebrew, e.transliteration, e.root, e.partOfSpeech, e.meaning]);
  return [['Hebrew', 'Transliteration', 'Root', 'Part of speech', 'English'], ...rows]
    .map((cells) => `${cells.join('\t')}\n`)
    .join('');
}
