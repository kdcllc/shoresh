// Looks up English words on pealim.com and writes a .tsv for Words → Import words.
// Usage: node scripts/pealim-words.ts <english>... [--file list.txt] [--out words.tsv] [--all] [--delay-ms N]
// Exit codes: 0 done, 1 a lookup failed or nothing was found, 2 usage error. Runs with Node type stripping, no dependencies.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export type FetchFn = typeof fetch;

export interface PealimEntry {
  hebrew: string;
  transliteration: string;
  root: string;
  partOfSpeech: string;
  meaning: string;
}

export interface Lookup {
  word: string;
  /** Entries with `word` as one of their meanings, best first. */
  matches: PealimEntry[];
  /** The other results, in Pealim's order. */
  others: PealimEntry[];
  error?: string;
}

export interface LookupOptions {
  delayMs: number;
  fetch?: FetchFn;
  delay?: (ms: number) => Promise<void>;
  onResult?: (lookup: Lookup) => void;
}

interface Args {
  words: string[];
  out: string;
  all: boolean;
  delayMs: number;
}

const REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_OUT = 'pealim-words.tsv';
const USAGE =
  'usage: node scripts/pealim-words.ts <english>... [--file list.txt] [--out words.tsv] [--all] [--delay-ms N]';

// ---------------------------------------------------------------------------
// Search page parsing
// ---------------------------------------------------------------------------

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([\da-f]+)|#(\d+)|([a-z]+));/gi, (whole, hex, dec, name) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    if (dec) return String.fromCodePoint(Number(dec));
    return ENTITIES[String(name).toLowerCase()] ?? whole;
  });
}

function textOf(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
}

/** Reads the results table of a search page; throws when the page is not laid out as expected. */
export function parseSearchPage(html: string): PealimEntry[] {
  const table = /<table[^>]*\bdict-table-t\b[^>]*>([\s\S]*?)<\/table>/.exec(html)?.[1];
  if (table === undefined) {
    if (/No results for/i.test(html)) return [];
    throw new Error('unexpected page layout (no results table); Pealim may have changed its pages');
  }
  const body = /<tbody[^>]*>([\s\S]*)<\/tbody>/.exec(table)?.[1] ?? '';
  return [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((row) => {
    const cells = [...(row[1] ?? '').matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((cell) => cell[1] ?? '');
    const [wordCell = '', rootCell = '', posCell = '', meaningCell = ''] = cells;
    const hebrew = textOf(/<span class="menukad">([\s\S]*?)<\/span>/.exec(wordCell)?.[1] ?? '');
    const meaning = textOf(meaningCell).replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').replace(/\s+/g, ' ').trim();
    if (hebrew === '' || meaning === '') {
      throw new Error('unexpected page layout (a row has no Hebrew or no meaning); Pealim may have changed its pages');
    }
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

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

/** Pealim's usage notes for rare or literary words; everyday words go before them. */
const UNCOMMON = /\([^)]*\b(?:rare|lit|arch|archaic|bibl|biblical|relig|obsolete|slang)\b[^)]*\)/i;

function normalizeEnglish(text: string): string {
  return text.toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').trim();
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

export function sortEntries(word: string, entries: PealimEntry[]): Pick<Lookup, 'matches' | 'others'> {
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
// Lookup and output
// ---------------------------------------------------------------------------

/** Looks the words up one at a time with a pause between requests; stops early when Pealim refuses. */
export async function lookUpWords(words: string[], options: LookupOptions): Promise<Lookup[]> {
  const doFetch = options.fetch ?? fetch;
  const delay = options.delay ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const lookups: Lookup[] = [];
  let refused = false;
  for (const [index, word] of words.entries()) {
    let lookup: Lookup = { word, matches: [], others: [] };
    if (refused) {
      lookup.error = 'skipped, Pealim refused an earlier request';
    } else {
      if (index > 0) await delay(options.delayMs);
      try {
        const res = await doFetch(`https://www.pealim.com/search/?q=${encodeURIComponent(word)}`, {
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        refused = res.status === 403 || res.status === 429;
        if (!res.ok) throw new Error(`Pealim answered with status ${res.status}`);
        lookup = { word, ...sortEntries(word, parseSearchPage(await res.text())) };
      } catch (error) {
        lookup.error = error instanceof Error ? error.message : String(error);
      }
    }
    lookups.push(lookup);
    options.onResult?.(lookup);
  }
  return lookups;
}

/** The entries to import: the best match per word, or every match with `all`; no entry twice. */
export function chooseEntries(lookups: Lookup[], all: boolean): PealimEntry[] {
  const chosen = new Map<string, PealimEntry>();
  for (const { matches } of lookups) {
    for (const entry of all ? matches : matches.slice(0, 1)) {
      chosen.set(`${entry.hebrew}\t${entry.meaning}`, entry);
    }
  }
  return [...chosen.values()];
}

/** Tab-separated text with the header names of docs/IMPORT.md, format 3. */
export function toTsv(entries: PealimEntry[]): string {
  const rows = entries.map((e) => [e.hebrew, e.transliteration, e.root, e.partOfSpeech, e.meaning]);
  return [['Hebrew', 'Transliteration', 'Root', 'Part of speech', 'English'], ...rows]
    .map((cells) => `${cells.join('\t')}\n`)
    .join('');
}

function show(entry: PealimEntry): string {
  return `${entry.hebrew} ${entry.transliteration} (${entry.meaning})`;
}

function report(lookup: Lookup, all: boolean): string {
  const { word, matches, others, error } = lookup;
  if (error !== undefined) return `! ${word}: ${error}`;
  const [best, ...rest] = matches;
  if (!best) {
    const near = others.slice(0, 3).map((entry) => `\n    near: ${show(entry)}`);
    return `- ${word}: ${near.length > 0 ? 'no exact match, not added' : 'not found'}${near.join('')}`;
  }
  return `+ ${word}: ${show(best)}${rest.map((entry) => `\n    ${all ? 'also added' : 'other match'}: ${show(entry)}`).join('')}`;
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

/** One word or phrase per line or comma; `#` starts a comment line. Repeats are dropped. */
export function splitWords(text: string): string[] {
  const words = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('#'))
    .flatMap((line) => line.split(','))
    .map(normalizeEnglish)
    .filter((word) => word !== '');
  return [...new Set(words)];
}

function parseArgs(argv: string[]): Args | string {
  const texts: string[] = [];
  let out = DEFAULT_OUT;
  let all = false;
  let delayMs = 1_000;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--all') {
      all = true;
    } else if (arg === '--file' || arg === '--out' || arg === '--delay-ms') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) return `${arg} needs a value`;
      if (arg === '--out') {
        out = value;
      } else if (arg === '--delay-ms') {
        if (!/^[1-9]\d*$/.test(value)) return `${arg} needs a positive integer`;
        delayMs = Number(value);
      } else {
        try {
          texts.push(readFileSync(value, 'utf8'));
        } catch {
          return `cannot read ${value}`;
        }
      }
    } else if (arg.startsWith('--')) {
      return `unknown option ${arg}`;
    } else {
      texts.push(arg);
    }
  }
  const words = splitWords(texts.join('\n'));
  return words.length === 0 ? 'expected at least one English word' : { words, out, all, delayMs };
}

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (typeof args === 'string') {
    console.error(`${args}\n${USAGE}`);
    return 2;
  }
  const lookups = await lookUpWords(args.words, {
    delayMs: args.delayMs,
    onResult: (lookup) => console.log(report(lookup, args.all)),
  });
  const entries = chooseEntries(lookups, args.all);
  const failed = lookups.filter((lookup) => lookup.error !== undefined).length;
  if (failed > 0) console.error(`\n${failed} lookup(s) failed; run those words again later`);
  if (entries.length === 0) {
    console.error('\nNo words to import; no file written');
    return 1;
  }
  writeFileSync(args.out, toTsv(entries));
  console.log(`\nWrote ${entries.length} word(s) to ${args.out}. In Shoresh: Words → Import words → choose this file, source Pealim.`);
  return failed > 0 ? 1 : 0;
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
