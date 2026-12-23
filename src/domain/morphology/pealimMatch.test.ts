import { describe, expect, it } from 'vitest';
import type { PealimEntry, PealimResult } from '../api';
import type { Binyan } from '../types';
import { matchNoun, matchVerb, nounQueries, sameSpelling, verbQueries } from './pealimMatch';
import type { Conjugation, NounCandidate, NounPattern } from './types';

function entry(hebrew: string, root: string, partOfSpeech: string): PealimEntry {
  return { hebrew, transliteration: '', root, partOfSpeech, meaning: 'x' };
}

function result(matches: PealimEntry[], others: PealimEntry[] = []): PealimResult {
  return { word: 'x', matches, others };
}

function verb(root: string, binyan: Binyan, infinitive?: string, past3ms?: string): Conjugation {
  const forms: Conjugation['forms'] = {};
  if (infinitive) forms.infinitive = { hebrew: infinitive, rules: ['strong.template'] };
  if (past3ms) forms.past3ms = { hebrew: past3ms, rules: ['strong.template'] };
  return { facts: { root, binyan }, forms, guessed: [] };
}

const PATTERN: NounPattern = {
  id: 'p',
  notation: 'x',
  hebrewName: 'x',
  kind: 'noun',
  gender: 'masculine',
  meaning: 'x',
  reliability: 'regular',
};

function noun(root: string, singular: string): NounCandidate {
  return { root, pattern: PATTERN, singular, rules: [] };
}

describe('sameSpelling', () => {
  it.each([
    ['לִכְתֹּב', 'לִכְתּוֹב'],
    ['סֻפַּר', 'סוּפַּר'],
    ['סִפּוּר', 'סִיפּוּר'],
    ['לְהִסָּגֵר', 'לְהִיסָּגֵר'],
    ['לְהֵעָזֵר', 'לְהֵיעָזֵר'],
    ['שַׁתְיָן', 'שַׁתְייָן'],
    ['סִפְרִיָּה', 'סִפְרִייָּה'],
    ['לְיַפּוֹת', 'לְייַפּוֹת'],
  ])('accepts %s with %s', (a, b) => {
    expect(sameSpelling(a, b)).toBe(true);
    expect(sameSpelling(b, a)).toBe(true);
  });

  it.each([
    ['מַרְאֶה', 'מַרְאָה'],
    ['לִמּוּד', 'לָמוּד'],
    ['כַּתָּב', 'כְּתָב'],
    ['שָׁר', 'שָׂר'],
    ['סֻפַּר', 'סֻפָּר'],
  ])('refuses %s with %s', (a, b) => {
    expect(sameSpelling(a, b)).toBe(false);
  });

  it.each([
    ['לְכַוֵּן', 'לְכַווֵּן'],
    ['לְהִתְכַּוֵּן', 'לְהִתְכַּווֵּן'],
    ['לְדַוֵּחַ', 'לְדַווֵּחַ'],
    ['לְהִוָּלֵד', 'לְהִיווָּלֵד'],
    ['כִּוּוּן', 'כִּיוּוּן'],
    ['שִׁוּוּק', 'שִׁיוּוּק'],
    ['דִּוּוּחַ', 'דִּיוּוּחַ'],
    ['רָוֻי', 'רָווּי'],
    ['טָוֻי', 'טָווּי'],
    ['לְקַוֹּת', 'לְקַוּוֹת'],
  ])('accepts the double vav %s with %s', (a, b) => {
    expect(sameSpelling(a, b)).toBe(true);
    expect(sameSpelling(b, a)).toBe(true);
  });

  it('keeps a vowel ו', () => {
    expect(sameSpelling('לְקַוּוֹת', 'לְקַוּוֹת')).toBe(true);
    expect(sameSpelling('גּוּר', 'גֵּר')).toBe(false);
    expect(sameSpelling('מוֹרֶה', 'מָרֶה')).toBe(false);
    expect(sameSpelling('צִיוֹן', 'צִן')).toBe(false);
  });

  it('ignores the order of marks and qamats against qamats qatan', () => {
    expect(sameSpelling('כָּ', 'כָּ')).toBe(true);
    expect(sameSpelling('חָכְמָה', 'חׇכְמָה')).toBe(true);
  });

  it('lets either side of a tilde match', () => {
    expect(sameSpelling('לִכְתֹּב~לִכְתּוֹב', 'לִכְתּוֹב')).toBe(true);
    expect(sameSpelling('לִכְתּוֹב', 'סֶפֶר~לִכְתֹּב')).toBe(true);
    expect(sameSpelling('סֶפֶר~כֶּלֶב', 'לִכְתּוֹב')).toBe(false);
  });
});

describe('queries', () => {
  const infinitives: Array<[string, string, Binyan, string]> = [
    ['לְהִסָּגֵר', 'להיסגר', 'nifal', 'סגר'],
    ['לְהֵעָזֵר', 'להיעזר', 'nifal', 'עזר'],
    ['לְיַפּוֹת', 'לייפות', 'piel', 'יפה'],
    ['לְהִוָּלֵד', 'להיוולד', 'nifal', 'ילד'],
    ['לִכְתּוֹב', 'לכתוב', 'paal', 'כתב'],
    ['לִכְתֹּב', 'לכתוב', 'paal', 'כתב'],
  ];

  it.each(infinitives)('the first verb query for %s is %s', (hebrew, first, binyan, root) => {
    const queries = verbQueries(verb(root, binyan, hebrew));
    expect(queries[0]).toBe(first);
    expect(new Set(queries).size).toBe(queries.length);
  });

  it.each([
    ['בְּנִיָּה', 'בנייה'],
    ['כִּלְיָה', 'כליה'],
    ['סִפְרִיָּה', 'ספרייה'],
    ['קִיּוּם', 'קיום'],
    ['סִפּוּר', 'סיפור'],
    ['לִמּוּד', 'לימוד'],
  ])('the first noun query for %s is %s', (singular, first) => {
    expect(nounQueries(noun('בנה', singular))[0]).toBe(first);
  });

  it.each([
    ['נִהוּל', 'ניהול', 'נהול'],
    ['שִׁעוּר', 'שיעור', 'שעור'],
    ['יִעוּץ', 'ייעוץ', 'יעוץ'],
    ['זִהוּי', 'זיהוי', 'זהוי'],
  ])('adds the י after hiriq when the next vowel is a vav: %s', (singular, first, second) => {
    expect(nounQueries(noun('x', singular))).toEqual([first, second]);
  });

  it('adds the י after hiriq before a letter with its own vowel and no dagesh', () => {
    expect(nounQueries(noun('מהר', 'מִהֹר'))[0]).toBe('מיהור');
  });

  it('does not double a first י', () => {
    expect(nounQueries(noun('ישב', 'יָשׁוּב'))[0]).toBe('ישוב');
  });

  it('does not double a consonant י after a vowel letter', () => {
    expect(verbQueries(verb('קים', 'pual', undefined, 'קוּיַּם'))[0]).toBe('קוים');
  });

  it('gives the pointed text with marks removed second, only when it differs', () => {
    expect(verbQueries(verb('ספר', 'piel', 'סִפּוּר'))).toEqual(['סיפור', 'ספור']);
    expect(verbQueries(verb('כתב', 'paal', 'לִכְתּוֹב'))).toEqual(['לכתוב']);
    expect(verbQueries(verb('כתב', 'paal', 'לִכְתֹּב'))).toEqual(['לכתוב', 'לכתב']);
  });

  it('uses the past he when there is no infinitive', () => {
    expect(verbQueries(verb('ספר', 'pual', undefined, 'סֻפַּר'))).toEqual(['סופר', 'ספר']);
    expect(verbQueries(verb('ספר', 'pual'))).toEqual([]);
  });
});

describe('matchVerb', () => {
  const write = verb('כתב', 'paal', 'לִכְתּוֹב');

  it('accepts a pa\'al result for pa\'al and refuses it for pi\'el', () => {
    const pealim = result([entry('לִכְתּוֹב', 'כ - ת - ב', 'verb – PA\'AL')]);
    expect(matchVerb(write, pealim)?.spelling).toBe('same');
    expect(matchVerb(verb('כתב', 'piel', 'לְכַתֵּב'), pealim)).toBeNull();
  });

  it('reads labels in any case and with any apostrophe, and searches others too', () => {
    expect(matchVerb(write, result([], [entry('לִכְתֹּב', 'כתב', 'Verb – pa’al')]))?.spelling).toBe('same');
    expect(matchVerb(verb('עזר', 'nifal', 'לְהֵעָזֵר'), result([entry('לְהֵיעָזֵר', 'ע - ז - ר', 'verb – NIF\'AL')]))?.spelling).toBe('same');
    expect(matchVerb(verb('כתב', 'hitpael', 'x'), result([entry('לְהִתְכַּתֵּב', 'כ-ת-ב', 'verb – HITPA\'EL')]))).not.toBeNull();
  });

  it('gives differs for the same root and binyan with another infinitive', () => {
    const match = matchVerb(write, result([entry('לִכְתַּב', 'כ - ת - ב', 'verb – PA\'AL')]));
    expect(match?.spelling).toBe('differs');
  });

  it('prefers the entry with the same spelling', () => {
    const other = entry('לִכְתַּב', 'כ - ת - ב', 'verb – PA\'AL');
    const same = entry('לִכְתּוֹב', 'כ - ת - ב', 'verb – PA\'AL');
    expect(matchVerb(write, result([other, same]))?.entry).toBe(same);
  });

  it('ignores final forms in the root and uses the past he when there is no infinitive', () => {
    const pual = verb('כסף', 'pual', undefined, 'כֻּסַּף');
    expect(matchVerb(pual, result([entry('כֻּסַּף', 'כ - ס - ף', 'verb – PU\'AL')]))?.spelling).toBe('same');
    expect(matchVerb(pual, result([entry('כֻּסַּף', 'כ - ס - פ', 'verb – PU\'AL')]))).not.toBeNull();
  });

  it('reads the hif\'il and huf\'al labels', () => {
    expect(matchVerb(verb('סגר', 'hifil', 'לְהַסְגִּיר'), result([entry('לְהַסְגִּיר', 'ס - ג - ר', 'verb – HIF\'IL')]))?.spelling).toBe('same');
    expect(matchVerb(verb('סגר', 'hufal', undefined, 'הֻסְגַּר'), result([entry('הֻסְגַּר', 'ס - ג - ר', 'verb – HUF\'AL')]))?.spelling).toBe('same');
  });

  it('gives null for an empty result, another root, or a noun', () => {
    expect(matchVerb(write, result([]))).toBeNull();
    expect(matchVerb(write, result([entry('לִשְׁמֹר', 'ש - מ - ר', 'verb – PA\'AL')]))).toBeNull();
    expect(matchVerb(write, result([entry('כְּתָב', 'כ - ת - ב', 'noun – masculine')]))).toBeNull();
  });
});

describe('matchNoun', () => {
  it('accepts the same root and spelling, and refuses other niqqud', () => {
    const wanted = noun('כתב', 'כְּתָב');
    const good = entry('כְּתָב', 'כ - ת - ב', 'noun – masculine');
    expect(matchNoun(wanted, result([good]))).toBe(good);
    expect(matchNoun(wanted, result([entry('כַּתָּב', 'כ - ת - ב', 'noun – masculine')]))).toBeNull();
  });

  it('accepts an adjective, searches others, and refuses another root or a verb', () => {
    const wanted = noun('חזק', 'חָזָק');
    const adjective = entry('חָזָק', 'ח - ז - ק', 'adjective');
    expect(matchNoun(wanted, result([], [adjective]))).toBe(adjective);
    expect(matchNoun(wanted, result([entry('חָזָק', 'ח - ז - ר', 'adjective')]))).toBeNull();
    expect(matchNoun(wanted, result([entry('חָזָק', 'ח - ז - ק', 'verb – PA\'AL')]))).toBeNull();
    expect(matchNoun(wanted, result([]))).toBeNull();
  });
});
