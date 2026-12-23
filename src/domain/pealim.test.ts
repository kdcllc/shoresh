import { describe, expect, it } from 'vitest';
import type { PealimEntry } from './api';
import { parseImport } from './importParse';
import { isHebrewQuery, normalizeQuery, parseSearchPage, pealimLookupUrl, sortEntries, toTsv } from './pealim';

// Everything below is made up: invented words and glosses in the markup of Pealim's pages.
const RLM = '&rlm;';

function form(hebrew: string, translit: string, alt = ''): string {
  const second = alt === '' ? '' : `<span> ~ ${alt}!${RLM}</span>`;
  return (
    `<div class="vf-search-result" onclick="x"><div class="vf-search-hebrew"><div><span><span class="audio-play" data-audio="a">&#128266;</span> ` +
    `<a href="/dict/9/#f"><span class="menukad">${hebrew}!${RLM}</span>${second}</a> <span class="transcription">${translit}</span></span></div></div>` +
    `<div class="vf-search-tpgn-and-meaning"><div class="vf-search-tpgn">Singular: </div><div class="vf-search-meaning">a made-up form</div></div></div>`
  );
}

interface HebrewEntry {
  hebrew: string;
  root?: string;
  pos: string;
  meaning: string;
  forms?: string[];
}

function hebrewEntry(e: HebrewEntry): string {
  const root = e.root === undefined ? '' : `<div class="verb-search-root"><span class="verb-search-label">Root: </span><a href="/r/">${e.root}</a></div>`;
  return (
    `<div class="verb-search-result" onclick="x"><div class="verb-search-data">` +
    `<div class="verb-search-lemma"><span><span class="audio-play" data-audio="a">&#128266;</span> <a href="/dict/1-x/"><span class="menukad">${e.hebrew}</span></a></span></div>` +
    root +
    `<div class="verb-search-binyan"><span class="verb-search-label">Part of speech: </span>${e.pos}</div>` +
    `<div class="verb-search-meaning">${e.meaning}</div>` +
    `<div class="verb-search-button"><a href="/dict/1-x/">Open</a></div></div>` +
    `<div class="verb-search-forms">${(e.forms ?? []).join('')}</div></div>`
  );
}

function hebrewPage(...entries: string[]): string {
  return `<div class="results-by-verb"><div class="search-heading">Results</div>${entries.join('\n')}</div>`;
}

const VERB = hebrewEntry({
  hebrew: 'לִזְמוֹל',
  root: 'ז - מ - ל',
  pos: "verb – <b>PA'AL</b>",
  meaning: '&#128640; to blorp, to glim &amp; sway',
  forms: [form('זָמַל', 'zam<b>a</b>l'), form('לִזְמוֹל', 'liz<b>mo</b>l', 'לִזְמֹל')],
});
const NOUN = hebrewEntry({
  hebrew: 'גֶּפֶל',
  pos: 'noun – ketel pattern, masculine',
  meaning: 'gleb',
  forms: [form('גְּפָלִים', 'gfal<b>i</b>m')],
});
const NOUN_FEMININE = hebrewEntry({
  hebrew: 'שִׁרְמָה',
  root: '-',
  pos: 'noun – kitla pattern, feminine',
  meaning: 'shirma',
});

function entry(hebrew: string, meaning = 'x'): PealimEntry {
  return { hebrew, transliteration: '', root: '', partOfSpeech: '', meaning };
}

describe('parseSearchPage, Hebrew layout', () => {
  it('reads Hebrew, root, part of speech and meaning, and takes the transliteration of the matching form', () => {
    expect(parseSearchPage(hebrewPage(VERB, NOUN))).toEqual([
      { hebrew: 'לִזְמוֹל', transliteration: 'lizmol', root: 'ז - מ - ל', partOfSpeech: "verb – PA'AL", meaning: 'to blorp, to glim & sway' },
      { hebrew: 'גֶּפֶל', transliteration: '', root: '', partOfSpeech: 'noun – ketel pattern, masculine', meaning: 'gleb' },
    ]);
  });

  it('gives an empty root for a missing or dashed root and an empty transliteration for an entry without forms', () => {
    const [only] = parseSearchPage(hebrewPage(NOUN_FEMININE));
    expect(only).toMatchObject({ hebrew: 'שִׁרְמָה', root: '', transliteration: '' });
  });

  it('tells no results from pages it does not know', () => {
    expect(parseSearchPage('<h3>No results for <i>אבג</i>.</h3>')).toEqual([]);
    expect(() => parseSearchPage('<p>New design</p>')).toThrow(/layout/);
    expect(() => parseSearchPage(hebrewPage(hebrewEntry({ hebrew: '', pos: 'noun', meaning: 'x' })))).toThrow(/layout/);
    expect(() => parseSearchPage(hebrewPage(hebrewEntry({ hebrew: 'גֶּפֶל', pos: 'noun', meaning: '&#128640;' })))).toThrow(/layout/);
  });

  it('leaves no tag behind, closed, nested or cut off, and keeps an escaped angle bracket', () => {
    const meaningOf = (meaning: string) => parseSearchPage(hebrewPage(hebrewEntry({ hebrew: 'גֶּפֶל', pos: 'noun', meaning })))[0]?.meaning;
    expect(meaningOf('gl<b title="x">e</b>b')).toBe('gleb');
    expect(meaningOf('gleb <scr<script>')).toBe('gleb');
    expect(meaningOf('gleb <script src="x"')).toBe('gleb');
    expect(meaningOf('gleb &lt; blorp')).toBe('gleb < blorp');
  });

  it('is read by the app importer as a verb with its binyan and a noun with its gender', () => {
    const { rows } = parseImport(toTsv(parseSearchPage(hebrewPage(VERB, NOUN, NOUN_FEMININE))));
    expect(rows).toEqual([
      { line: 2, hebrew: 'לִזְמוֹל', english: 'to blorp, to glim & sway', transliteration: 'lizmol', root: 'זמל', partOfSpeech: 'verb', binyan: 'paal' },
      { line: 3, hebrew: 'גֶּפֶל', english: 'gleb', partOfSpeech: 'noun', pattern: 'ketel', gender: 'masculine' },
      { line: 4, hebrew: 'שִׁרְמָה', english: 'shirma', partOfSpeech: 'noun', pattern: 'kitla', gender: 'feminine' },
    ]);
  });

  it('stays fast on a large page', () => {
    const many = hebrewPage(...Array.from({ length: 300 }, () => VERB));
    const started = Date.now();
    expect(parseSearchPage(many.repeat(1))).toHaveLength(300);
    expect(many.length).toBeGreaterThan(100_000);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('sortEntries for a Hebrew query', () => {
  it('keeps every entry as a match, the entry spelled like the query first, then Pealim order', () => {
    const entries = [entry('אָבָג'), entry('שֶׁלֶךְ'), entry('דהו'), entry('שלך')];
    const { matches, others } = sortEntries('שלך', entries);
    expect(matches.map((e) => e.hebrew)).toEqual(['שֶׁלֶךְ', 'שלך', 'אָבָג', 'דהו']);
    expect(others).toEqual([]);
  });

  it('ignores niqqud and direction marks in the query and treats final letters like regular ones', () => {
    const { matches } = sortEntries('‏שֶׁלֶכ ', [entry('אבג'), entry('שלך')]);
    expect(matches.map((e) => e.hebrew)).toEqual(['שלך', 'אבג']);
  });

  it('leaves English ranking as it was', () => {
    const { matches, others } = sortEntries('light', [entry('א', 'to light'), entry('ב', 'light'), entry('ג', 'traffic light')]);
    expect(matches.map((e) => e.hebrew)).toEqual(['ב', 'א']);
    expect(others.map((e) => e.hebrew)).toEqual(['ג']);
  });
});

describe('queries', () => {
  it('recognises Hebrew and normalises each kind', () => {
    expect(isHebrewQuery('ab שלום')).toBe(true);
    expect(isHebrewQuery('Hello')).toBe(false);
    expect(normalizeQuery('  Ice   CREAM ')).toBe('ice cream');
    expect(normalizeQuery('‏ שֶׁלֶךְ  אבג ‎')).toBe('שֶׁלֶךְ  אבג');
  });

  it('builds the lookup address', () => {
    expect(pealimLookupUrl('ice cream')).toBe('https://www.pealim.com/search/?q=ice%20cream');
    expect(pealimLookupUrl('שלך')).toBe('https://www.pealim.com/search/?q=%D7%A9%D7%9C%D7%9A');
  });
});
