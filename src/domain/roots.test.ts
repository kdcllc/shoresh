import { describe, expect, it } from 'vitest';
import type { Binyan } from './types';
import { BINYANIM, binyanLabel, formatRoot, parseRoot, pealimSearchUrl } from './roots';

const MAQAF = '\u05BE';

describe('parseRoot', () => {
  it.each([
    ['כתב', 'כתב'],
    ['כ.ת.ב', 'כתב'],
    ['כ-ת-ב', 'כתב'],
    ['כ־ת־ב', 'כתב'],
    ['כ ת ב', 'כתב'],
    ['  כתב  ', 'כתב'],
  ])('accepts %s', (input, expected) => {
    expect(parseRoot(input)).toBe(expected);
  });

  it('accepts niqqud, including dagesh and shin/sin dots', () => {
    expect(parseRoot('כָּתַב')).toBe('כתב');
    expect(parseRoot('שָׁמַר')).toBe('שמר');
    expect(parseRoot('שׂ.ר.ף')).toBe('שרפ');
  });

  it('maps final letters to their regular forms', () => {
    expect(parseRoot('ספר')).toBe('ספר');
    expect(parseRoot('לכד')).toBe('לכד');
    expect(parseRoot('ערך')).toBe('ערכ');
    expect(parseRoot('מ.ל.ך')).toBe('מלכ');
    expect(parseRoot('שלם')).toBe('שלמ');
  });

  it('accepts four-letter roots', () => {
    expect(parseRoot('תרגם')).toBe('תרגמ');
    expect(parseRoot('ת-ר-ג-ם')).toBe('תרגמ');
  });

  it('returns null for empty or blank input', () => {
    expect(parseRoot('')).toBeNull();
    expect(parseRoot('   ')).toBeNull();
    expect(parseRoot('.-')).toBeNull();
  });

  it('returns null for fewer than 3 Hebrew letters', () => {
    expect(parseRoot('כת')).toBeNull();
    expect(parseRoot('כ.ת')).toBeNull();
    expect(parseRoot('כָּ')).toBeNull();
  });

  it('returns null for more than 4 Hebrew letters', () => {
    expect(parseRoot('התכתב')).toBeNull();
    expect(parseRoot('ה-ת-כ-ת-ב')).toBeNull();
  });

  it('returns null for any non-Hebrew letter', () => {
    expect(parseRoot('abc')).toBeNull();
    expect(parseRoot('כתb')).toBeNull();
    expect(parseRoot('כ1ב')).toBeNull();
    expect(parseRoot('כ/ת/ב')).toBeNull();
  });
});

describe('formatRoot', () => {
  it('joins the letters with maqaf U+05BE', () => {
    expect(formatRoot('כתב')).toBe('כ־ת־ב');
    expect(formatRoot('כתב')).toBe(`כ${MAQAF}ת${MAQAF}ב`);
  });

  it('shows the last letter as stored, not as a final form', () => {
    expect(formatRoot('מלכ')).toBe(`מ${MAQAF}ל${MAQAF}כ`);
  });

  it('formats four-letter roots', () => {
    expect(formatRoot('תרגמ')).toBe(`ת${MAQAF}ר${MAQAF}ג${MAQAF}מ`);
  });
});

describe('BINYANIM', () => {
  it('lists the seven binyanim in order with names and Hebrew names', () => {
    expect(BINYANIM).toEqual([
      { id: 'paal', name: "Pa'al", hebrew: '\u05E4\u05B8\u05BC\u05E2\u05B7\u05DC' },
      { id: 'nifal', name: "Nif'al", hebrew: '\u05E0\u05B4\u05E4\u05B0\u05E2\u05B7\u05DC' },
      { id: 'piel', name: "Pi'el", hebrew: '\u05E4\u05B4\u05BC\u05E2\u05B5\u05DC' },
      { id: 'pual', name: "Pu'al", hebrew: '\u05E4\u05BB\u05BC\u05E2\u05B7\u05DC' },
      { id: 'hifil', name: "Hif'il", hebrew: '\u05D4\u05B4\u05E4\u05B0\u05E2\u05B4\u05D9\u05DC' },
      { id: 'hufal', name: "Huf'al", hebrew: '\u05D4\u05BB\u05E4\u05B0\u05E2\u05B7\u05DC' },
      {
        id: 'hitpael',
        name: "Hitpa'el",
        hebrew: '\u05D4\u05B4\u05EA\u05B0\u05E4\u05B7\u05BC\u05E2\u05B5\u05DC',
      },
    ]);
  });
});

describe('binyanLabel', () => {
  it.each<[Binyan, string]>([
    ['paal', "Pa'al (פָּעַל)"],
    ['nifal', "Nif'al (נִפְעַל)"],
    ['piel', "Pi'el (פִּעֵל)"],
    ['pual', "Pu'al (פֻּעַל)"],
    ['hifil', "Hif'il (הִפְעִיל)"],
    ['hufal', "Huf'al (הֻפְעַל)"],
    ['hitpael', "Hitpa'el (הִתְפַּעֵל)"],
  ])('labels %s', (id, expected) => {
    expect(binyanLabel(id)).toBe(expected);
  });

  it('matches "<name> (<hebrew>)" for every entry', () => {
    for (const b of BINYANIM) {
      expect(binyanLabel(b.id)).toBe(`${b.name} (${b.hebrew})`);
    }
  });
});

describe('pealimSearchUrl', () => {
  it('builds the Pealim search URL with the encoded root', () => {
    expect(pealimSearchUrl('כתב')).toBe('https://www.pealim.com/search/?q=%D7%9B%D7%AA%D7%91');
    expect(pealimSearchUrl('כתב')).toBe(
      `https://www.pealim.com/search/?q=${encodeURIComponent('כתב')}`,
    );
  });
});
