// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { chooseEntries, lookUpWords, splitWords } from '../../scripts/pealim-words';
import type { PealimEntry } from '../../src/domain/api';
import { parseSearchPage, sortEntries, toTsv } from '../../src/domain/pealim';
import { parseImport } from '../../src/domain/importParse';

// Made-up rows in the layout of a Pealim search page.
function row(hebrew: string, translit: string, root: string, pos: string, meaning: string): string {
  return (
    `<tr onclick="x"><td><span class="dict-lemma"><span><span class="audio-play">&#128266;</span> <a href="/dict/1/">` +
    `<span class="menukad">${hebrew}</span></a></span></span><span class="dict-transcription">${translit}</span></td>` +
    `<td>${root}</td><td>${pos}</td><td class="dict-meaning">${meaning}</td></tr>`
  );
}

function page(...rows: string[]): string {
  return `<h3>Results</h3><table class="table dict-table-t"><thead><tr><th>Word</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

const ROOM = row('חֶדֶר', 'ch<b>e</b>der', '<a href="#">ח - ד - ר</a>', 'Noun – ketel pattern, <i>masculine</i>', '🚪 room');
const DANCE = row('לִרְקוֹד', 'lirk<b>o</b>d', 'ר - ק - ד', "Verb – <i>pa'al</i>", 'to dance, to move &amp; sway');
const NONE = "<h3>No results for <i>zz</i>.</h3>";

function entry(hebrew: string, meaning: string): PealimEntry {
  return { hebrew, transliteration: '', root: '', partOfSpeech: '', meaning };
}

describe('parseSearchPage', () => {
  it('reads the rows, keeping niqqud and dropping markup, entities and emoji', () => {
    expect(parseSearchPage(page(ROOM, DANCE))).toEqual([
      { hebrew: 'חֶדֶר', transliteration: 'cheder', root: 'ח - ד - ר', partOfSpeech: 'Noun – ketel pattern, masculine', meaning: 'room' },
      { hebrew: 'לִרְקוֹד', transliteration: 'lirkod', root: 'ר - ק - ד', partOfSpeech: "Verb – pa'al", meaning: 'to dance, to move & sway' },
    ]);
  });

  it('tells no results from a page it does not know', () => {
    expect(parseSearchPage(NONE)).toEqual([]);
    expect(() => parseSearchPage('<p>New design</p>')).toThrow(/layout/);
    expect(() => parseSearchPage(page('<tr><td>x</td></tr>'))).toThrow(/layout/);
  });
});

describe('sortEntries', () => {
  it('puts the closest meaning first and keeps mere mentions apart', () => {
    const entries = [
      entry('א', 'to light'),
      entry('ב', 'lamp, light'),
      entry('ג', 'light, easy'),
      entry('ד', 'light (rare)'),
      entry('ה', 'light'),
      entry('ו', 'to dim (a light)'),
      entry('ז', 'traffic light'),
    ];
    const { matches, others } = sortEntries('Light', entries);
    expect(matches.map((e) => e.hebrew)).toEqual(['ה', 'ג', 'ב', 'ד', 'א']);
    expect(others.map((e) => e.hebrew)).toEqual(['ו', 'ז']);
  });

  it('matches only verbs when asked for "to ..."', () => {
    const { matches } = sortEntries('to walk', [entry('א', 'walk, journey'), entry('ב', 'to walk')]);
    expect(matches.map((e) => e.hebrew)).toEqual(['ב']);
  });
});

describe('lookUpWords', () => {
  it('encodes the word, pauses between requests and keeps going after a failure', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 500 }))
      .mockResolvedValueOnce(new Response(page(ROOM)));
    const delay = vi.fn(() => Promise.resolve());
    const lookups = await lookUpWords(['living room', 'room'], { delayMs: 7, fetch: fetchFn, delay });
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      'https://www.pealim.com/search/?q=living%20room',
      'https://www.pealim.com/search/?q=room',
    ]);
    expect(delay.mock.calls).toEqual([[7]]);
    expect(lookups[0]?.error).toContain('500');
    expect(lookups[1]?.matches[0]?.hebrew).toBe('חֶדֶר');
  });

  it('sends nothing more once Pealim refuses', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 429 }));
    const lookups = await lookUpWords(['a', 'b', 'c'], { delayMs: 1, fetch: fetchFn, delay: () => Promise.resolve() });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(lookups.every((l) => l.error !== undefined)).toBe(true);
  });
});

describe('output', () => {
  it('takes the best match, or all of them, without repeats', () => {
    const a = entry('א', 'light');
    const b = entry('ב', 'light, easy');
    const lookups = [
      { word: 'light', matches: [a, b], others: [] },
      { word: 'lights', matches: [a], others: [] },
    ];
    expect(chooseEntries(lookups, false)).toEqual([a]);
    expect(chooseEntries(lookups, true)).toEqual([a, b]);
  });

  it('is read by the app importer with every detail', () => {
    const { format, rows } = parseImport(toTsv(parseSearchPage(page(ROOM, DANCE))));
    expect(format).toBe('tsv');
    expect(rows).toEqual([
      { line: 2, hebrew: 'חֶדֶר', english: 'room', transliteration: 'cheder', root: 'חדר', partOfSpeech: 'noun', pattern: 'ketel', gender: 'masculine' },
      { line: 3, hebrew: 'לִרְקוֹד', english: 'to dance, to move & sway', transliteration: 'lirkod', root: 'רקד', partOfSpeech: 'verb', binyan: 'paal' },
    ]);
  });
});

it('splitWords reads lines and commas, skipping comments and repeats', () => {
  expect(splitWords('# list\r\nBook, ice  cream\n\nbook\nto walk')).toEqual(['book', 'ice cream', 'to walk']);
});

it('splitWords keeps Hebrew words as typed and still lower-cases English', () => {
  expect(splitWords('\u200Fשלום\u200F, Book\n\u05D1\u05B7\u05BC\u05D9\u05B4\u05EA')).toEqual(['שלום', 'book', '\u05D1\u05B7\u05BC\u05D9\u05B4\u05EA']);
});
