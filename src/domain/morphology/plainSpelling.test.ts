// The everyday spelling of pointed words. Examples are common words, one or more for each rule in docs/HEBREW.md.

import { describe, expect, it } from 'vitest';
import type { Binyan } from '../types';
import { inflectNoun, type NounFormSlot } from './nounForms';
import { plainNounSpelling, plainSpelling, plainVerbSpelling } from './plainSpelling';
import type { FormSlot } from './types';

describe('plainSpelling', () => {
  it.each([
    // י for "i" in an open syllable or before a doubled letter, not before a letter with shva
    ['דִּבּוּר', 'דיבור'], ['סִפֵּר', 'סיפר'], ['נִהֵל', 'ניהל'], ['מִכְתָּב', 'מכתב'], ['שִׂמְחָה', 'שמחה'], ['שִׁיר', 'שיר'],
    // ו for "o" and "u"
    ['לִכְתֹּב', 'לכתוב'], ['סֻפַּר', 'סופר'], ['חֳדָשִׁים', 'חודשים'], ['צָהֳרַיִם', 'צוהריים'], ['שָׁמַיִם', 'שמיים'], ['מַיִם', 'מים'], ['בַּיִת', 'בית'], ['תֹּאכַל', 'תאכל'], ['לִקְרֹא', 'לקרוא'],
    // a consonant י or ו is doubled inside a word, not beside a vowel letter or before a final ה
    ['סִפְרִיָּה', 'ספרייה'], ['בִּנְיָן', 'בניין'], ['לְיַפּוֹת', 'לייפות'], ['יֶלֶד', 'ילד'], ['כִּלְיָה', 'כליה'], ['הָיָה', 'היה'], ['קִוָּה', 'קיווה'],
  ])('%s is written %s', (pointed, plain) => {
    expect(plainSpelling(pointed)).toBe(plain);
  });

  it('leaves text without niqqud, and other text, as it is', () => {
    expect(plainSpelling('דבור')).toBe('דבור');
    expect(plainSpelling('')).toBe('');
    expect(plainSpelling('book')).toBe('book');
  });

  it('gives no niqqud back', () => {
    expect(plainSpelling('בֵּית סֵפֶר')).toBe('בית ספר');
  });
});

describe('plainNounSpelling', () => {
  it.each([['תָּכְנִית', 'תוכנית'], ['קָרְבָּן', 'קורבן'], ['דָּבָר', 'דבר'], ['שָׁלוֹם', 'שלום']])('%s is written %s', (pointed, plain) => {
    expect(plainNounSpelling(pointed)).toBe(plain);
  });
});

describe('plainVerbSpelling', () => {
  it.each<[string, FormSlot, Binyan, string]>([
    ['לְהִסָּגֵר', 'infinitive', 'nifal', 'להיסגר'],
    ['לְהֵעָזֵר', 'infinitive', 'nifal', 'להיעזר'],
    ['תֵּרָשֵׁם', 'future2ms', 'nifal', 'תירשם'],
    ['אֶכָּנֵס', 'future1s', 'nifal', 'אכנס'],
    ['אֶסּוֹג', 'future1s', 'nifal', 'איסוג'],
    ['נִכְנַס', 'past3ms', 'nifal', 'נכנס'],
    ['הִכִּיר', 'past3ms', 'hifil', 'הכיר'],
    ['הִצַּגְתִּי', 'past1s', 'hifil', 'הצגתי'],
    ['הִכָּנְסוּ', 'imperativeP', 'nifal', 'היכנסו'],
    ['בֵּרַכְתִּי', 'past1s', 'piel', 'בירכתי'],
    ['לָלֶכֶת', 'infinitive', 'paal', 'ללכת'],
  ])('%s (%s, %s) is written %s', (pointed, slot, binyan, plain) => {
    expect(plainVerbSpelling(pointed, slot, binyan)).toBe(plain);
  });
});

describe('the everyday spelling of noun forms', () => {
  it.each<[string, 'masculine' | 'feminine', NounFormSlot, string]>([
    ['סֵפֶר', 'masculine', 's.1s', 'ספרי'],
    ['סֵפֶר', 'masculine', 'p.1s', 'ספריי'],
    ['סֵפֶר', 'masculine', 'p.2fs', 'ספרייך'],
    ['סֵפֶר', 'masculine', 'p.2ms', 'ספריך'],
    ['כְּתוֹבֶת', 'feminine', 's.1s', 'כתובתי'],
    ['שׁוֹרֶשׁ', 'masculine', 'p.construct', 'שורשי'],
    ['יוֹפִי', 'masculine', 's.3fs', 'יופייה'],
    ['זִכָּרוֹן', 'masculine', 's.construct', 'זיכרון'],
    ['סִפּוּר', 'masculine', 'p.construct', 'סיפורי'],
  ])('%s (%s) %s is written %s', (hebrew, gender, slot, plain) => {
    expect(inflectNoun({ hebrew, gender })?.forms[slot]?.plain).toBe(plain);
  });
});
