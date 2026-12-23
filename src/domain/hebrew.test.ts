import { describe, expect, it } from 'vitest';
import { hasHebrew, hasNiqqud, normalizeFinals, sameWord, stripNiqqud, toSearchKey } from './hebrew';

const cp = (code: number): string => String.fromCodePoint(code);

/** Every code point docs/HEBREW.md lists as niqqud or cantillation. */
const MARK_CODE_POINTS: number[] = [
  ...Array.from({ length: 0x05af - 0x0591 + 1 }, (_, i) => 0x0591 + i), // cantillation
  ...Array.from({ length: 0x05bd - 0x05b0 + 1 }, (_, i) => 0x05b0 + i), // sheva..meteg
  0x05bf, // rafe
  0x05c1, // shin dot
  0x05c2, // sin dot
  0x05c4, // upper dot
  0x05c5, // lower dot
  0x05c7, // qamats qatan
];

/** Code points in or next to the Hebrew block that are NOT niqqud or cantillation. */
const KEPT_NEIGHBOURS: number[] = [
  0x0590, // just below cantillation range (unassigned)
  0x05be, // maqaf, between meteg and rafe
  0x05c0, // paseq
  0x05c3, // sof pasuq
  0x05c6, // nun hafukha
  0x05c8, // just above qamats qatan (unassigned)
  0x05f3, // geresh
  0x05f4, // gershayim
];

describe('stripNiqqud', () => {
  it('removes shin dot, qamats and holam male (שָׁלוֹם)', () => {
    expect(stripNiqqud('שָׁלוֹם')).toBe('שלום');
  });

  it('removes sin dot (שָׂרָה)', () => {
    expect(stripNiqqud('שָׂרָה')).toBe('שרה');
  });

  it('removes dagesh (הַבַּיִת)', () => {
    expect(stripNiqqud('הַבַּיִת')).toBe('הבית');
  });

  it('removes qamats qatan, rafe, upper and lower dots', () => {
    expect(stripNiqqud(`כ${cp(0x05c7)}ל`)).toBe('כל');
    expect(stripNiqqud(`ב${cp(0x05bf)}ת`)).toBe('בת');
    expect(stripNiqqud(`א${cp(0x05c4)}ב${cp(0x05c5)}`)).toBe('אב');
  });

  it('removes cantillation marks', () => {
    expect(stripNiqqud(`בְּרֵאשִׁ${cp(0x0596)}ית`)).toBe('בראשית');
    expect(stripNiqqud(`א${cp(0x0591)}ב${cp(0x05af)}`)).toBe('אב');
  });

  it('removes every listed niqqud and cantillation code point', () => {
    for (const code of MARK_CODE_POINTS) {
      expect(stripNiqqud(`א${cp(code)}ב`), code.toString(16)).toBe('אב');
    }
  });

  it('keeps code points next to the listed ranges', () => {
    for (const code of KEPT_NEIGHBOURS) {
      const input = `א${cp(code)}ב`;
      expect(stripNiqqud(input), code.toString(16)).toBe(input);
    }
  });

  it('keeps letters, final letters, Latin, digits and punctuation', () => {
    const input = 'אבגדהוזחטיכךלמםנןסעפףצץקרשת Hello, World! 123 (ok)?';
    expect(stripNiqqud(input)).toBe(input);
  });

  it('returns an empty string for empty input', () => {
    expect(stripNiqqud('')).toBe('');
  });
});

describe('normalizeFinals', () => {
  it('maps every final letter to its regular form', () => {
    expect(normalizeFinals('ךםןףץ')).toBe('כמנפצ');
  });

  it('maps final letters inside words', () => {
    expect(normalizeFinals('מלך')).toBe('מלכ');
    expect(normalizeFinals('שלום')).toBe('שלומ');
    expect(normalizeFinals('ארץ')).toBe('ארצ');
  });

  it('leaves regular letters, niqqud, Latin and digits unchanged', () => {
    const input = 'כמנפצ שָׁ abc 123';
    expect(normalizeFinals(input)).toBe(input);
  });
});

describe('toSearchKey', () => {
  it('ignores niqqud: שָׁלוֹם and שלום share a key', () => {
    expect(toSearchKey('שָׁלוֹם')).toBe(toSearchKey('שלום'));
    expect(toSearchKey('שלום')).toBe('שלומ');
  });

  it('strips niqqud then maps the final kaf (מֶלֶךְ)', () => {
    expect(toSearchKey('מֶלֶךְ')).toBe('מלכ');
  });

  it('ignores final-letter forms', () => {
    expect(toSearchKey('מלך')).toBe(toSearchKey('מלכ'));
  });

  it('ignores cantillation', () => {
    expect(toSearchKey(`בְּרֵאשִׁ${cp(0x0596)}ית`)).toBe('בראשית');
  });

  it('drops maqaf', () => {
    expect(toSearchKey('בֵּית־סֵפֶר')).toBe('ביתספר');
  });

  it('drops gershayim, Hebrew or ASCII', () => {
    expect(toSearchKey('צה״ל')).toBe('צהל');
    expect(toSearchKey('צה"ל')).toBe('צהל');
  });

  it('drops geresh, Hebrew or ASCII', () => {
    expect(toSearchKey('ג׳ירפה')).toBe('גירפה');
    expect(toSearchKey("ג'ירפה")).toBe('גירפה');
  });

  it('lowercases Latin and handles mixed Hebrew and English', () => {
    expect(toSearchKey('Shalom שָׁלוֹם HELLO')).toBe('shalom שלומ hello');
  });

  it('trims and collapses whitespace', () => {
    expect(toSearchKey('  כֶּלֶב \t\n  גָּדוֹל  ')).toBe('כלב גדול');
  });

  it('returns an empty string for blank input', () => {
    expect(toSearchKey('')).toBe('');
    expect(toSearchKey(' \t ')).toBe('');
  });
});

describe('hasHebrew', () => {
  it('is true when a Hebrew letter is present', () => {
    expect(hasHebrew('א')).toBe(true);
    expect(hasHebrew('ת')).toBe(true);
    expect(hasHebrew('ך')).toBe(true);
    expect(hasHebrew('word: שָׁלוֹם')).toBe(true);
  });

  it('is false without a letter in U+05D0–U+05EA', () => {
    expect(hasHebrew('')).toBe(false);
    expect(hasHebrew('hello 123')).toBe(false);
    expect(hasHebrew(cp(0x05b8))).toBe(false); // a lone qamats
    expect(hasHebrew('־׳״')).toBe(false); // maqaf, geresh, gershayim
    expect(hasHebrew(cp(0x05cf))).toBe(false); // just below alef
    expect(hasHebrew(cp(0x05eb))).toBe(false); // just above tav
    expect(hasHebrew(cp(0x05f0))).toBe(false); // Yiddish double vav
  });
});

describe('hasNiqqud', () => {
  it('is false for bare letters, Latin and empty input', () => {
    expect(hasNiqqud('שלום')).toBe(false);
    expect(hasNiqqud('hello')).toBe(false);
    expect(hasNiqqud('')).toBe(false);
  });

  it('is true for pointed text', () => {
    expect(hasNiqqud('שָׁלוֹם')).toBe(true);
    expect(hasNiqqud('word: מֶלֶךְ')).toBe(true);
  });

  it('is true for every code point stripNiqqud removes', () => {
    for (const code of MARK_CODE_POINTS) {
      expect(hasNiqqud(`א${cp(code)}`), code.toString(16)).toBe(true);
    }
  });

  it('is false for marks stripNiqqud keeps', () => {
    for (const code of KEPT_NEIGHBOURS) {
      expect(hasNiqqud(`א${cp(code)}`), code.toString(16)).toBe(false);
    }
  });
});

describe('sameWord', () => {
  it('compares niqqud only when both spellings have it', () => {
    expect(sameWord('סֵפֶר', 'ספר')).toBe(true);
    expect(sameWord('ספר', 'סֵפֶר')).toBe(true);
    expect(sameWord('סֵפֶר', 'סֵפֶר')).toBe(true);
    expect(sameWord('סֵפֶר', 'סַפָּר')).toBe(false);
    expect(sameWord('ספר', 'שיר')).toBe(false);
  });

  it('ignores the order in which the marks of a letter are stored', () => {
    expect(sameWord('\u05D1\u05BC\u05B7', '\u05D1\u05B7\u05BC')).toBe(true);
  });
});
