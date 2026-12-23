import { describe, expect, it } from 'vitest';
import { ROOT_FAMILIES } from '../seed/rootFamilies';
import type { Gender } from '../types';
import { NOUN_FORM_SLOTS, inflectNoun, nounFormEnglish, type NounFormSlot } from './nounForms';
import { RULE_NOTES } from './ruleNotes';

const nfc = (s: string) => s.normalize('NFC');
const nouns = ROOT_FAMILIES.flatMap((f) => f.words).filter((w) => w.partOfSpeech === 'noun');

const all = (hebrew: string, gender: Gender = 'masculine', plural?: string) =>
  inflectNoun({ hebrew, gender, ...(plural ? { plural } : {}) });
const form = (hebrew: string, slot: NounFormSlot, gender?: Gender) => all(hebrew, gender)?.forms[slot]?.hebrew;

describe('inflectNoun', () => {
  it('gives all 22 forms of סֵפֶר', () => {
    const expected = [
      'סֵפֶר', 'סִפְרִי', 'סִפְרְךָ', 'סִפְרֵךְ', 'סִפְרוֹ', 'סִפְרָהּ', 'סִפְרֵנוּ', 'סִפְרְכֶם', 'סִפְרְכֶן', 'סִפְרָם', 'סִפְרָן',
      'סִפְרֵי', 'סְפָרַי', 'סְפָרֶיךָ', 'סְפָרַיִךְ', 'סְפָרָיו', 'סְפָרֶיהָ', 'סְפָרֵינוּ', 'סִפְרֵיכֶם', 'סִפְרֵיכֶן', 'סִפְרֵיהֶם', 'סִפְרֵיהֶן',
    ];
    const r = all('סֵפֶר');
    expect(NOUN_FORM_SLOTS.map((s) => r?.forms[s]?.hebrew)).toEqual(expected.map(nfc));
    expect(r?.plural).toBe(nfc('סְפָרִים'));
  });

  it('builds the forms of nouns outside the built-in list by their shape', () => {
    expect(form('מֶלֶךְ', 's.1s')).toBe(nfc('מַלְכִּי'));
    expect(form('מֶלֶךְ', 'p.construct')).toBe(nfc('מַלְכֵי'));
    expect(form('רַקְדָן', 'p.construct')).toBe(nfc('רַקְדָנֵי'));
    expect(form('מִשְׁפָּחָה', 's.construct', 'feminine')).toBe(nfc('מִשְׁפַּחַת'));
    expect(form('מִשְׁפָּחָה', 's.1s', 'feminine')).toBe(nfc('מִשְׁפַּחְתִּי'));
    expect(form('זִכָּרוֹן', 's.construct')).toBe(nfc('זִכְרוֹן'));
    expect(form('רוֹחַב', 's.1s')).toBe(nfc('רָחְבִּי'));
    expect(form('הוֹלֵךְ', 's.1s')).toBe(nfc('הוֹלְכִי'));
    expect(all('שׁוֹרֶשׁ')?.plural).toBe(nfc('שֳׁרָשִׁים'));
    expect(form('הֶסְכֵּם', 's.1s')).toBe(nfc('הֶסְכֵּמִי'));
  });

  it('leaves out what it cannot know instead of guessing', () => {
    // The first vowel before an ending is not known for this noun.
    const nezeq = all('נֶזֶק');
    expect(nezeq?.forms['s.construct']?.hebrew).toBe(nfc('נֶזֶק'));
    expect(nezeq?.forms['s.1s']).toBeUndefined();
    expect(nezeq?.forms['p.construct']).toBeUndefined();
    expect(nezeq?.forms['p.2mp']).toBeUndefined();
    expect(nezeq?.forms['p.1s']?.hebrew).toBe(nfc('נְזָקַי'));
    // A noun with no plural has no plural forms.
    expect(Object.keys(all('מֵידָע')?.forms ?? {}).some((s) => s.startsWith('p.'))).toBe(false);
    // A plural that the rules do not give stops the plural forms.
    expect(all('מִגְדָּל', 'masculine', 'מִגְדָּלוֹת')?.forms['p.1s']).toBeUndefined();
    for (const bad of ['', 'abc', 'ספר', 'א', 'מִרְפָּאָה']) expect(all(bad, 'feminine'), bad).toBeNull();
  });

  it('gives only plural forms to a noun that has only a plural', () => {
    const r = all('מְגוּרִים');
    expect(r?.forms['p.1s']?.hebrew).toBe(nfc('מְגוּרַי'));
    expect(Object.keys(r?.forms ?? {}).every((s) => s.startsWith('p.'))).toBe(true);
  });

  it('explains every form with notes that exist, and names a vowel change only where there is one', () => {
    for (const w of nouns) {
      for (const f of Object.values(all(w.hebrew, w.gender)?.forms ?? {})) {
        expect(f.rules.length).toBeGreaterThan(0);
        expect(new Set(f.rules).size).toBe(f.rules.length);
        for (const id of f.rules) expect(RULE_NOTES[id]).toBeDefined();
      }
    }
    expect(all('דָּבָר')?.forms['s.construct']?.rules).toContain('noun.vowels_change');
    expect(all('תַּלְמִיד')?.forms['s.1s']?.rules).toEqual(['noun.owner']);
    expect(all('טוֹבָה', 'feminine')?.forms['s.1s']?.rules).toEqual(['noun.owner', 'noun.construct_t']);
  });
});

describe('nounFormEnglish', () => {
  it('uses the first meaning, without its notes and article', () => {
    expect(nounFormEnglish('s.1s', 'book')).toBe('my book');
    expect(nounFormEnglish('s.construct', 'letter (that you mail)')).toBe('letter of');
    expect(nounFormEnglish('p.3fp', 'a walk; walking')).toBe('their (f.) walks');
    expect(nounFormEnglish('s.2mp', 'pupil, student')).toBe('your (m. pl.) pupil');
  });

  it('makes the English plural', () => {
    expect(nounFormEnglish('p.1s', 'story')).toBe('my stories');
    expect(nounFormEnglish('p.1s', 'address')).toBe('my addresses');
    expect(nounFormEnglish('p.1s', 'a piece of news; knowledge')).toBe('my pieces of news');
    expect(nounFormEnglish('p.1s', 'person')).toBe('my people');
    expect(nounFormEnglish('p.1s', 'housing, living quarters (plural)')).toBe('my housing');
  });
});
