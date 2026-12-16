import { describe, expect, it } from 'vitest';
import {
  LETTER_ROWS,
  MAQAF,
  NIQQUD_ROWS,
  deleteBackward,
  insertText,
  type KeyboardKey,
} from './hebrewKeyboard';

const chars = (rows: readonly (readonly KeyboardKey[])[]): string[] => rows.map((r) => r.map((k) => k.char).join(''));

describe('layout', () => {
  it('has the three Israeli letter rows left to right', () => {
    expect(chars(LETTER_ROWS)).toEqual(['קראטוןםפ', 'שדגכעיחלךף', 'זסבהנמצתץ']);
    expect(LETTER_ROWS.map((r) => r.length)).toEqual([8, 10, 9]);
  });

  it('has 22 letters and 5 final forms, each once', () => {
    const all = LETTER_ROWS.flat().map((k) => k.char);
    expect(new Set(all).size).toBe(27);
    expect(all.filter((c) => 'ךםןףץ'.includes(c))).toHaveLength(5);
    for (let c = 0x05d0; c <= 0x05ea; c++) expect(all).toContain(String.fromCharCode(c));
  });

  it('names finals and keeps every name unique', () => {
    const keys = [...LETTER_ROWS.flat(), ...NIQQUD_ROWS.flat(), MAQAF];
    expect(new Set(keys.map((k) => k.name)).size).toBe(keys.length);
    const byChar = (c: string) => keys.find((k) => k.char === c)?.name;
    expect(byChar('ך')).toBe('final kaf');
    expect(byChar('ם')).toBe('final mem');
    expect(byChar('ן')).toBe('final nun');
    expect(byChar('ף')).toBe('final pe');
    expect(byChar('ץ')).toBe('final tsadi');
  });

  it('has two rows of 7 niqqud points in the documented range', () => {
    expect(NIQQUD_ROWS.map((r) => r.length)).toEqual([7, 7]);
    const pts = NIQQUD_ROWS.flat().map((k) => k.char.charCodeAt(0));
    expect(pts).toEqual([0x05b0, 0x05b4, 0x05b5, 0x05b6, 0x05b7, 0x05b8, 0x05b9, 0x05bb, 0x05bc, 0x05c1, 0x05c2, 0x05b1, 0x05b2, 0x05b3]);
    expect(NIQQUD_ROWS.flat().every((k) => k.char.length === 1)).toBe(true);
    for (const p of pts) expect(p >= 0x05b0 && p <= 0x05bd || p === 0x05c1 || p === 0x05c2).toBe(true);
    expect(NIQQUD_ROWS[0]?.map((k) => k.name)).toEqual(['sheva', 'hiriq', 'tsere', 'segol', 'patah', 'qamats', 'holam']);
    expect(NIQQUD_ROWS[1]?.map((k) => k.name)).toEqual([
      'qubuts', 'dagesh', 'shin dot', 'sin dot', 'hataf segol', 'hataf patah', 'hataf qamats',
    ]);
  });

  it('has maqaf', () => {
    expect(MAQAF).toEqual({ char: '\u05BE', name: 'maqaf' });
  });
});

describe('insertText', () => {
  it('inserts a point after a letter in the middle of a word', () => {
    const r = insertText({ value: 'שלום', start: 1, end: 1 }, '\u05B8');
    expect(r).toEqual({ value: 'ש\u05B8לום', start: 2, end: 2 });
  });

  it('replaces a selection and collapses after the text', () => {
    expect(insertText({ value: 'abcd', start: 1, end: 3 }, 'XY')).toEqual({ value: 'aXYd', start: 3, end: 3 });
  });

  it('inserts at caret 0 and at the end', () => {
    expect(insertText({ value: 'ab', start: 0, end: 0 }, 'x')).toEqual({ value: 'xab', start: 1, end: 1 });
    expect(insertText({ value: 'ab', start: 2, end: 2 }, 'x')).toEqual({ value: 'abx', start: 3, end: 3 });
  });

  it('does not reorder typed text', () => {
    const marks = String.fromCharCode(0x05bc, 0x05b7); // dagesh, patah: NFC would swap them
    expect(insertText({ value: 'ב', start: 1, end: 1 }, marks).value).toBe('ב' + marks);
    const r = insertText({ value: 'ב', start: 1, end: 1 }, '\u05B7\u05B8');
    expect(r.value).toBe('ב\u05B7\u05B8');
  });
});

describe('deleteBackward', () => {
  it('deletes a vowel and keeps its letter', () => {
    const r = deleteBackward({ value: 'ש\u05B8לום', start: 2, end: 2 });
    expect(r).toEqual({ value: 'שלום', start: 1, end: 1 });
  });

  it('deletes the selection', () => {
    expect(deleteBackward({ value: 'abcd', start: 1, end: 3 })).toEqual({ value: 'ad', start: 1, end: 1 });
  });

  it('leaves the value unchanged at caret 0', () => {
    expect(deleteBackward({ value: 'abc', start: 0, end: 0 })).toEqual({ value: 'abc', start: 0, end: 0 });
  });

  it('deletes an emoji whole', () => {
    const v = 'a😀b';
    expect(deleteBackward({ value: v, start: 3, end: 3 })).toEqual({ value: 'ab', start: 1, end: 1 });
  });

  it('deletes a lone surrogate unit alone', () => {
    expect(deleteBackward({ value: '\uDE00', start: 1, end: 1 })).toEqual({ value: '', start: 0, end: 0 });
  });
});

describe('out-of-range offsets', () => {
  it('clamps and orders without throwing', () => {
    expect(insertText({ value: 'abc', start: 99, end: 99 }, 'x')).toEqual({ value: 'abcx', start: 4, end: 4 });
    expect(insertText({ value: 'abc', start: -5, end: -1 }, 'x')).toEqual({ value: 'xabc', start: 1, end: 1 });
    expect(insertText({ value: 'abcd', start: 3, end: 1 }, 'X')).toEqual({ value: 'aXd', start: 2, end: 2 });
    expect(deleteBackward({ value: 'abc', start: 50, end: 50 })).toEqual({ value: 'ab', start: 2, end: 2 });
    expect(deleteBackward({ value: 'abc', start: 2, end: 0 })).toEqual({ value: 'c', start: 0, end: 0 });
    expect(deleteBackward({ value: '', start: -1, end: 4 })).toEqual({ value: '', start: 0, end: 0 });
  });
});
