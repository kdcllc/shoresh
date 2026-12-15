// Looks up English or Hebrew words on pealim.com and writes a .tsv for Words → Import words.
// Usage: node scripts/pealim-words.ts <english>... [--file list.txt] [--out words.tsv] [--all] [--delay-ms N]
// Exit codes: 0 done, 1 a lookup failed or nothing was found, 2 usage error. Runs with Node type stripping, no dependencies.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { PealimEntry } from '../src/domain/api.ts';
import { isHebrewQuery, normalizeQuery, parseSearchPage, pealimLookupUrl, sortEntries, toTsv } from '../src/domain/pealim.ts';

export type FetchFn = typeof fetch;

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
        const res = await doFetch(pealimLookupUrl(word), {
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
    .map((word) => (isHebrewQuery(word) ? normalizeQuery(word) : normalizeQuery(word).replace(/\u2019/g, "'")))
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
