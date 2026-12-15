import { describe, expect, it } from 'vitest';
import { ROOT_FAMILIES } from '../seed/rootFamilies';
import { findVerbFacts, VERB_FACTS } from './verbFacts';

const seedVerbs = ROOT_FAMILIES.flatMap((family) =>
  family.words.filter((w) => w.partOfSpeech === 'verb').map((w) => `${family.root}/${w.binyan}`),
);

describe('VERB_FACTS', () => {
  it('has exactly one entry per built-in verb, in the seed order', () => {
    expect(seedVerbs).toHaveLength(48);
    expect(VERB_FACTS.map((f) => `${f.root}/${f.binyan}`)).toEqual(seedVerbs);
    expect(new Set(seedVerbs).size).toBe(48);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(VERB_FACTS)).toBe(true);
    expect(VERB_FACTS.every((f) => Object.isFrozen(f))).toBe(true);
    expect(Object.isFrozen(findVerbFacts('שמח', 'paal')?.sin)).toBe(true);
  });

  it('states the future vowel of every pa\'al verb', () => {
    for (const f of VERB_FACTS.filter((x) => x.binyan === 'paal')) {
      expect(f.futureVowel, f.root).toBeDefined();
    }
  });

  it('holds the facts of the reference verbs', () => {
    const get = (r: string, b: 'paal' | 'piel' | 'hifil') => findVerbFacts(r, b);
    expect(get('למד', 'paal')?.futureVowel).toBe('a');
    expect(get('גדל', 'paal')).toMatchObject({ futureVowel: 'a', presentType: 'stativeE' });
    expect(get('שמח', 'paal')).toMatchObject({ futureVowel: 'a', presentType: 'stativeE', sin: [0] });
    expect(get('כתב', 'paal')?.futureVowel).toBe('o');
    expect(get('ישב', 'paal')).toMatchObject({ futureVowel: 'e', firstLetter: 'drops', infinitive: 'short' });
    expect(get('יצא', 'paal')).toMatchObject({ futureVowel: 'e', firstLetter: 'drops', infinitive: 'short' });
    expect(get('ידע', 'paal')).toMatchObject({ futureVowel: 'e', firstLetter: 'drops', infinitive: 'short' });
    expect(get('אהב', 'paal')?.futureVowel).toBe('a');
    expect(get('חשב', 'paal')?.firstGuttural).toBe('closed');
    expect(get('נסע', 'paal')).toMatchObject({ firstLetter: 'merges', infinitive: 'regular' });
    expect(get('שיר', 'paal')?.middleVowel).toBe('i');
    expect(get('שאל', 'paal')?.futureVowel).toBe('a');
    expect(get('שמח', 'piel')?.sin).toEqual([0]);
    expect(get('ידע', 'hifil')?.firstLetter).toBe('drops');
    expect(get('יצא', 'hifil')?.firstLetter).toBe('drops');
  });

  it('sets irregular only for halakh, natan and hera', () => {
    const irregular = VERB_FACTS.filter((f) => f.irregular !== undefined).map((f) => `${f.root}/${f.binyan}/${f.irregular}`);
    expect(irregular).toEqual(['הלכ/paal/halakh', 'ראה/hifil/hera', 'נתנ/paal/natan']);
  });
});

describe('findVerbFacts', () => {
  it('accepts every form parseRoot accepts', () => {
    const plain = findVerbFacts('כתב', 'paal');
    expect(plain).toBeDefined();
    expect(findVerbFacts('כ.ת.ב', 'paal')).toBe(plain);
    expect(findVerbFacts('כ־ת־ב', 'paal')).toBe(plain);
    expect(findVerbFacts('כּתב', 'paal')).toBe(plain);
    expect(findVerbFacts('נתן', 'paal')).toMatchObject({ futureVowel: 'e', irregular: 'natan' });
    expect(findVerbFacts('הלך', 'paal')).toMatchObject({ futureVowel: 'e', irregular: 'halakh' });
  });

  it('returns undefined for unknown verbs and unparsable roots', () => {
    expect(findVerbFacts('כתב', 'hifil')).toBeUndefined();
    expect(findVerbFacts('abc', 'paal')).toBeUndefined();
    expect(findVerbFacts('', 'paal')).toBeUndefined();
  });
});
