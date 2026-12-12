import { describe, expect, it } from 'vitest';
import { hasNiqqud, toSearchKey } from '../hebrew';
import { BINYANIM, parseRoot } from '../roots';
import { allSeedWords, findFamily, findSeedWord, ROOT_FAMILIES } from './index';

const REQUIRED_ROOTS = [
  'כתב', 'קרא', 'למד', 'אכל', 'שתה', 'הלכ', 'דבר', 'אהב', 'ישב', 'עבד',
  'שמר', 'ספר', 'גדל', 'קטנ', 'שמח', 'ראה', 'ידע', 'נתנ', 'חשב', 'סגר',
  'פתח', 'רצה', 'עזר', 'שאל', 'יצא', 'בנה', 'גור', 'שלמ', 'טוב', 'יפה',
];

const BINYAN_IDS = new Set<string>(BINYANIM.map((b) => b.id));
const WORDS = allSeedWords();

describe('ROOT_FAMILIES', () => {
  it('has at least 30 families', () => {
    expect(ROOT_FAMILIES.length).toBeGreaterThanOrEqual(30);
  });

  it.each(REQUIRED_ROOTS)('includes the root %s', (root) => {
    expect(ROOT_FAMILIES.some((f) => f.root === root)).toBe(true);
  });

  it('stores every root in parseRoot form and gives it a short meaning', () => {
    for (const family of ROOT_FAMILIES) {
      expect(parseRoot(family.root), family.root).toBe(family.root);
      expect(family.meaning.trim().length, family.root).toBeGreaterThan(0);
      expect(family.meaning.length, family.root).toBeLessThanOrEqual(40);
    }
  });

  it('has no duplicate roots', () => {
    const roots = ROOT_FAMILIES.map((f) => f.root);
    expect(new Set(roots).size).toBe(roots.length);
  });

  it('has no duplicate niqqud spellings within a family', () => {
    for (const family of ROOT_FAMILIES) {
      const spellings = family.words.map((w) => w.hebrew);
      expect(new Set(spellings).size, family.root).toBe(spellings.length);
    }
  });

  it('gives every family 3 or more words', () => {
    for (const family of ROOT_FAMILIES) {
      expect(family.words.length, family.root).toBeGreaterThanOrEqual(3);
    }
  });

  it('gives every word full niqqud, a transliteration, an English gloss and a part of speech', () => {
    expect(WORDS.length).toBeGreaterThan(0);
    for (const { root, word } of WORDS) {
      const label = `${root}: ${word.hebrew}`;
      expect(hasNiqqud(word.hebrew), label).toBe(true);
      expect(word.transliteration.trim(), label).not.toBe('');
      expect(/[a-z]/i.test(word.transliteration), label).toBe(true);
      expect(word.english.trim(), label).not.toBe('');
      expect(word.partOfSpeech, label).toBeTruthy();
      if (word.pattern !== undefined) expect(word.pattern, label).toMatch(/C/);
    }
  });

  it('writes every Hebrew string with Hebrew letters and marks only, each mark following a letter', () => {
    const wellFormed = /^(?:[א-ת][֑-ׇֽֿׁׂׅׄ]*)+$/;
    for (const { word } of WORDS) {
      const strings = [
        word.hebrew,
        ...Object.values(word.forms ?? {}),
        ...(word.adjectiveForms ? [word.adjectiveForms.ms, word.adjectiveForms.fs] : []),
      ];
      for (const s of strings) expect(s, word.hebrew).toMatch(wellFormed);
    }
  });

  it('gives every noun a gender', () => {
    const nouns = WORDS.filter(({ word }) => word.partOfSpeech === 'noun');
    expect(nouns.length).toBeGreaterThan(0);
    for (const { word } of nouns) {
      expect(['masculine', 'feminine'], word.hebrew).toContain(word.gender);
    }
  });

  it('gives every verb a binyan, pointed forms and an English present', () => {
    const verbs = WORDS.filter(({ word }) => word.partOfSpeech === 'verb');
    expect(verbs.length).toBeGreaterThan(0);
    for (const { word } of verbs) {
      const label = word.hebrew;
      expect(word.binyan && BINYAN_IDS.has(word.binyan), label).toBe(true);
      const forms = word.forms;
      expect(forms, label).toBeDefined();
      for (const key of ['infinitive', 'presentMs', 'presentFs', 'past3ms'] as const) {
        const form = forms?.[key];
        expect(typeof form, `${label} ${key}`).toBe('string');
        expect(hasNiqqud(form ?? ''), `${label} ${key}`).toBe(true);
      }
      expect(forms?.past3ms, label).toBe(word.hebrew);
      expect(word.englishPresent3s?.trim(), label).toBeTruthy();
    }
  });

  it('gives every adjective pointed masculine and feminine forms', () => {
    const adjectives = WORDS.filter(({ word }) => word.partOfSpeech === 'adjective');
    expect(adjectives.length).toBeGreaterThan(0);
    for (const { word } of adjectives) {
      const forms = word.adjectiveForms;
      expect(forms, word.hebrew).toBeDefined();
      expect(hasNiqqud(forms?.ms ?? ''), word.hebrew).toBe(true);
      expect(hasNiqqud(forms?.fs ?? ''), word.hebrew).toBe(true);
      expect(forms?.ms, word.hebrew).toBe(word.hebrew);
    }
  });

  it('is frozen', () => {
    expect(Object.isFrozen(ROOT_FAMILIES)).toBe(true);
    expect(Object.isFrozen(ROOT_FAMILIES[0]?.words[0])).toBe(true);
  });
});

describe('findFamily', () => {
  it.each(['כתב', 'כ־ת־ב', 'כ.ת.ב', 'כ-ת-ב', 'כ ת ב', 'כָּתַב'])('resolves %s to כתב', (input) => {
    expect(findFamily(input)?.root).toBe('כתב');
  });

  it('accepts final letters in the typed root', () => {
    expect(findFamily('נתן')?.root).toBe('נתנ');
    expect(findFamily('ש-ל-ם')?.root).toBe('שלמ');
    expect(findFamily('הלך')?.root).toBe('הלכ');
  });

  it('returns undefined for unknown or invalid roots', () => {
    expect(findFamily('זזז')).toBeUndefined();
    expect(findFamily('')).toBeUndefined();
    expect(findFamily('abc')).toBeUndefined();
  });
});

describe('findSeedWord', () => {
  it('resolves כתב with and without niqqud to the root כתב', () => {
    expect(findSeedWord('כתב')?.family.root).toBe('כתב');
    expect(findSeedWord('כָּתַב')?.family.root).toBe('כתב');
  });

  it('returns the exact niqqud spelling of each homograph (כָּתַב / כְּתָב)', () => {
    // Precondition: both spellings share one search key, so only niqqud tells them apart.
    expect(toSearchKey('כָּתַב')).toBe(toSearchKey('כְּתָב'));
    const verb = findSeedWord('כָּתַב');
    const noun = findSeedWord('כְּתָב');
    expect(verb?.word.hebrew).toBe('כָּתַב');
    expect(verb?.word.partOfSpeech).toBe('verb');
    expect(noun?.word.hebrew).toBe('כְּתָב');
    expect(noun?.word.partOfSpeech).toBe('noun');
  });

  it('returns the exact niqqud spelling of each homograph (סָפַר / סֵפֶר)', () => {
    expect(toSearchKey('סָפַר')).toBe(toSearchKey('סֵפֶר'));
    expect(findSeedWord('סָפַר')?.word.hebrew).toBe('סָפַר');
    expect(findSeedWord('סֵפֶר')?.word.hebrew).toBe('סֵפֶר');
    expect(findSeedWord('סִפֵּר')?.word.hebrew).toBe('סִפֵּר');
  });

  it('prefers an exact niqqud match over the part-of-speech hint', () => {
    expect(findSeedWord('סֵפֶר', 'verb')?.word.hebrew).toBe('סֵפֶר');
  });

  it('uses the part of speech to choose among bare-letter matches', () => {
    // Precondition: the first bare-letter match in family order is the verb.
    expect(findSeedWord('ספר')?.word.partOfSpeech).toBe('verb');
    const noun = findSeedWord('ספר', 'noun');
    expect(noun?.word.hebrew).toBe('סֵפֶר');
    expect(noun?.word.partOfSpeech).toBe('noun');
    const verb = findSeedWord('ספר', 'verb');
    expect(verb?.word.hebrew).toBe('סָפַר');
    expect(verb?.word.partOfSpeech).toBe('verb');
  });

  it('falls back to the first match in family order when the hint matches nothing', () => {
    expect(findSeedWord('ספר', 'adjective')?.word.hebrew).toBe('סָפַר');
  });

  it('ignores final-letter forms and surrounding whitespace', () => {
    expect(findSeedWord('  מכתב ')?.word.hebrew).toBe('מִכְתָּב');
    expect(findSeedWord('שלום')?.family.root).toBe('שלמ');
    expect(findSeedWord('שלומ')?.family.root).toBe('שלמ');
  });

  it('returns undefined for empty or unknown input', () => {
    expect(findSeedWord('')).toBeUndefined();
    expect(findSeedWord('   ')).toBeUndefined();
    expect(findSeedWord('זזזזז')).toBeUndefined();
  });
});

describe('allSeedWords', () => {
  it('lists every word of every family once, in family order, with its root', () => {
    const expected = ROOT_FAMILIES.flatMap((f) => f.words.map((word) => ({ root: f.root, word })));
    expect(allSeedWords()).toEqual(expected);
    expect(allSeedWords()[0]?.word).toBe(ROOT_FAMILIES[0]?.words[0]);
  });
});
