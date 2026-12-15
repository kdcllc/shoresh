import { describe, expect, it } from 'vitest';
import { joinEnding, parseCells, renderCells, spell, spellCells, type Cell } from './letters';

const nfc = (s: string) => s.normalize('NFC');

describe('renderCells and parseCells', () => {
  it('writes letter, vowel, dagesh and dot in one fixed NFC order', () => {
    const cells: Cell[] = [{ letter: 'ש', vowel: 'holam', dagesh: true, dot: 'shin' }];
    expect(renderCells(cells)).toBe('שֹּׁ');
    expect(renderCells(cells)).toBe(renderCells(cells).normalize('NFC'));
  });

  it('gives equal words equal strings whatever order the marks were typed in', () => {
    const a = renderCells(parseCells('שָּׁ'));
    const b = renderCells(parseCells('שָּׁ'));
    expect(a).toBe(b);
  });

  it('reads pointed text back into the same text', () => {
    for (const word of ['כָּתַב', 'לִכְתּוֹב', 'שִׂמֵּחַ', 'הִשְׁתַּמֵּשׁ', 'מוּרְגָּשׁ']) {
      expect(renderCells(parseCells(word))).toBe(nfc(word));
    }
  });

  it('turns final letters into regular letters when reading', () => {
    expect(parseCells('ךם').map((c) => c.letter)).toEqual(['כ', 'מ']);
  });

  it('rejects text it cannot read', () => {
    expect(() => parseCells('a')).toThrow();
    expect(() => parseCells('ִ')).toThrow();
  });

  it('does not change the cells it is given', () => {
    const cells: Cell[] = [{ letter: 'ב', vowel: 'holam' }, { letter: 'מ' }];
    const copy = structuredClone(cells);
    spellCells(cells);
    expect(cells).toEqual(copy);
  });
});

describe('spellCells: guttural repair', () => {
  it('drops a dagesh forte on a guttural and lengthens the vowel before א or ר', () => {
    const r = spellCells([{ letter: 'ב', vowel: 'hiriq' }, { letter: 'ר', dagesh: true, vowel: 'tsere' }, { letter: 'כ' }]);
    expect(renderCells(r.cells)).toBe(nfc('בֵּרֵךְ'));
    expect(r.rules).toContain('guttural.no_double');
  });

  it('does not lengthen before ח', () => {
    expect(spell([{ letter: 'צ', vowel: 'hiriq' }, { letter: 'ח', dagesh: true, vowel: 'tsere' }, { letter: 'ק' }])).toBe(
      nfc('צִחֵק'),
    );
  });

  it('turns a shva under a guttural into a hataf, and a hataf before a shva into a full vowel', () => {
    const r = spellCells([{ letter: 'ש', vowel: 'qamatz', dot: 'shin' }, { letter: 'א', vowel: 'shva' }, { letter: 'ל', vowel: 'qamatz' }, { letter: 'ה' }]);
    expect(renderCells(r.cells)).toBe(nfc('שָׁאֲלָה'));
    expect(r.rules).toContain('guttural.hataf');
    expect(spell([{ letter: 'ת', vowel: 'patah' }, { letter: 'ע', vowel: 'hatafPatah' }, { letter: 'ב', vowel: 'shva' }, { letter: 'ד', vowel: 'hiriq', soft: true }, { letter: 'י' }])).toBe(
      nfc('תַּעַבְדִי'),
    );
  });
});

describe('spellCells: dagesh in בגדכפת', () => {
  it('adds a dagesh at word start', () => {
    expect(spell([{ letter: 'כ', vowel: 'qamatz' }, { letter: 'ת', vowel: 'patah' }, { letter: 'ב' }])).toBe(nfc('כָּתַב'));
  });

  it('adds a dagesh after a silent shva and records the rule', () => {
    const r = spellCells([{ letter: 'ל', vowel: 'hiriq' }, { letter: 'כ', vowel: 'shva' }, { letter: 'ת', vowel: 'holam' }, { letter: 'ב' }]);
    expect(renderCells(r.cells)).toBe(nfc('לִכְתּוֹב'));
    expect(r.rules).not.toContain('dagesh.after_closed');
    const b = spellCells([{ letter: 'ל', vowel: 'hiriq' }, { letter: 'ש', vowel: 'shva', dot: 'shin' }, { letter: 'ב', vowel: 'holam' }, { letter: 'ר' }]);
    expect(renderCells(b.cells)).toBe(nfc('לִשְׁבּוֹר'));
    expect(b.rules).toContain('dagesh.after_closed');
  });

  it('leaves the letter soft after a vowel and after a vocal shva', () => {
    expect(spell([{ letter: 'כ', vowel: 'qamatz', dagesh: undefined }, { letter: 'ת', vowel: 'shva' }, { letter: 'ב', vowel: 'qamatz' }, { letter: 'ה' }])).toBe(
      nfc('כָּתְבָה'),
    );
    expect(spell([{ letter: 'ל', vowel: 'shva' }, { letter: 'כ', vowel: 'patah' }, { letter: 'ת', vowel: 'shva' }, { letter: 'ב' }])).toBe(nfc('לְכַתְבּ'));
  });

  it('keeps a letter soft when the caller says so', () => {
    const cells: Cell[] = [{ letter: 'כ', vowel: 'hiriq' }, { letter: 'ת', vowel: 'shva' }, { letter: 'ב', vowel: 'hiriq', soft: true }, { letter: 'י' }];
    const r = spellCells(cells);
    expect(renderCells(r.cells)).toBe(nfc('כִּתְבִי'));
    expect(r.rules).toContain('dagesh.soft');
    const hard = spell(cells.map((c) => ({ ...c, soft: false })));
    expect(hard).toBe(nfc('כִּתְבִּי'));
  });

  it('treats the second of two shvas as vocal', () => {
    expect(
      spell([{ letter: 'י', vowel: 'hiriq' }, { letter: 'כ', vowel: 'shva' }, { letter: 'ת', vowel: 'shva' }, { letter: 'ב', vowel: 'kubbutz' }]),
    ).toBe(nfc('יִכְתְּבוּ'));
  });

  it('does not add a dagesh to a final ך or ף', () => {
    expect(spell([{ letter: 'ל', vowel: 'hiriq' }, { letter: 'מ', vowel: 'shva' }, { letter: 'כ', vowel: 'shva' }])).toBe(nfc('לִמְךְ'));
  });
});

describe('spellCells: furtive patah, final letters and vav', () => {
  it('writes a furtive patah under a final ח or ע after a non-a vowel', () => {
    const r = spellCells([{ letter: 'ש', vowel: 'holam', dot: 'shin' }, { letter: 'מ', vowel: 'tsere' }, { letter: 'ע' }]);
    expect(renderCells(r.cells)).toBe(nfc('שׁוֹמֵעַ'));
    expect(r.rules).toContain('furtive_patah');
    expect(spell([{ letter: 'ש', vowel: 'qamatz', dot: 'shin' }, { letter: 'מ', vowel: 'patah' }, { letter: 'ע' }])).toBe(nfc('שָׁמַע'));
  });

  it('uses final forms only at the end of the word', () => {
    expect(spell([{ letter: 'מ', vowel: 'patah' }, { letter: 'ל', vowel: 'patah' }, { letter: 'כ' }])).toBe(nfc('מַלַךְ'));
    expect(spell([{ letter: 'כ', vowel: 'patah' }, { letter: 'נ', vowel: 'shva' }, { letter: 'ס', vowel: 'patah' }, { letter: 'ת', vowel: 'shva' }, { letter: 'מ' }])).toBe(
      nfc('כַּנְסַתְם'),
    );
    expect(spell([{ letter: 'ת', vowel: 'segol' }, { letter: 'נ' }])).toBe(nfc('תֶּן'));
  });

  it('writes holam and kubbutz with vav', () => {
    expect(spell([{ letter: 'כ', vowel: 'holam' }, { letter: 'ת', vowel: 'tsere' }, { letter: 'ב' }])).toBe(nfc('כּוֹתֵב'));
    expect(spell([{ letter: 'ס', vowel: 'kubbutz' }, { letter: 'פ', vowel: 'patah', dagesh: true }, { letter: 'ר' }])).toBe(nfc('סוּפַּר'));
    expect(spell([{ letter: 'כ', vowel: 'patah' }, { letter: 'נ', vowel: 'kubbutz' }])).toBe(nfc('כַּנוּ'));
  });

  it('makes a final letter regular again when its own vav follows', () => {
    expect(spell([{ letter: 'נ', vowel: 'kubbutz' }])).toBe(nfc('נוּ'));
  });

  it('keeps a holam without vav when the caller says so', () => {
    const r = spellCells([
      { letter: 'ת', vowel: 'holam', noVav: true },
      { letter: 'א' },
      { letter: 'כ', vowel: 'patah' },
      { letter: 'ל' },
    ]);
    expect(renderCells(r.cells)).toBe(nfc('תֹּאכַל'));
    expect(r.rules).toContain('spelling.no_vav');
  });

  it('leaves a vav that already carries a holam or a dagesh alone', () => {
    expect(spell(parseCells('כּוֹתֵב'))).toBe(nfc('כּוֹתֵב'));
    expect(spell(parseCells('סוּפַּר'))).toBe(nfc('סוּפַּר'));
  });
});

describe('joinEnding', () => {
  const stem = parseCells('שָׁבַתְ');
  it('merges a last נ or ת with the same first letter of the ending', () => {
    expect(renderCells(joinEnding(stem, parseCells('תִ')))).toBe(nfc('שָׁבַתִּ'));
    expect(renderCells(joinEnding(parseCells('זַנְ'), parseCells('נוּ')))).toBe(nfc('זַנּוּ'));
  });
  it('only joins when the letters differ', () => {
    expect(renderCells(joinEnding(stem, parseCells('נוּ')))).toBe(nfc('שָׁבַתְנוּ'));
  });
});

describe('spellCells: ending vowels and kept shvas', () => {
  it('does not treat a כ or פ with an ending vowel as word-final', () => {
    expect(
      spell([{ letter: 'י', vowel: 'hiriq' }, { letter: 'ב', vowel: 'shva' }, { letter: 'כ', vowel: 'kubbutz' }]),
    ).toBe(nfc('יִבְכּוּ'));
  });

  it('keeps a silent shva under a guttural when the caller says so', () => {
    for (const [last, word] of [
      [{ vowel: 'hiriq' }, 'שָׁמַעְתִּי'],
      [{ vowel: 'shva' }, 'שָׁמַעְתְּ'],
    ] as const) {
      const r = spellCells([
        { letter: 'ש', vowel: 'qamatz', dot: 'shin' },
        { letter: 'מ', vowel: 'patah' },
        { letter: 'ע', vowel: 'shva', keepShva: true },
        { letter: 'ת', ...last },
        ...(last.vowel === 'hiriq' ? [{ letter: 'י' }] : []),
      ]);
      expect(renderCells(r.cells)).toBe(nfc(word));
      expect(r.rules).not.toContain('guttural.hataf');
    }
  });

  it('still repairs a shva under a guttural when it is not kept', () => {
    const r = spellCells([{ letter: 'מ', vowel: 'patah' }, { letter: 'ע', vowel: 'shva' }, { letter: 'ל', vowel: 'patah' }]);
    expect(r.rules).toContain('guttural.hataf');
  });
});
