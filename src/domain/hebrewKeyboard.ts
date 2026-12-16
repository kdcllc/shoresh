// On-screen Hebrew keyboard: key layout and caret-aware edits. Pure functions; no React, no DOM.
// Text is edited exactly as typed (docs/HEBREW.md): nothing is reordered or normalized.

export interface KeyboardKey {
  char: string;
  /** English spoken name, unique across all keys. */
  name: string;
}

const key = (char: string, name: string): KeyboardKey => ({ char, name });

/** Letter rows in standard Israeli order, listed left to right as on a physical keyboard. */
export const LETTER_ROWS: readonly (readonly KeyboardKey[])[] = [
  [
    key('ק', 'qof'),
    key('ר', 'resh'),
    key('א', 'alef'),
    key('ט', 'tet'),
    key('ו', 'vav'),
    key('ן', 'final nun'),
    key('ם', 'final mem'),
    key('פ', 'pe'),
  ],
  [
    key('ש', 'shin'),
    key('ד', 'dalet'),
    key('ג', 'gimel'),
    key('כ', 'kaf'),
    key('ע', 'ayin'),
    key('י', 'yod'),
    key('ח', 'het'),
    key('ל', 'lamed'),
    key('ך', 'final kaf'),
    key('ף', 'final pe'),
  ],
  [
    key('ז', 'zayin'),
    key('ס', 'samekh'),
    key('ב', 'bet'),
    key('ה', 'he'),
    key('נ', 'nun'),
    key('מ', 'mem'),
    key('צ', 'tsadi'),
    key('ת', 'tav'),
    key('ץ', 'final tsadi'),
  ],
];

/** Niqqud rows; every point lies in the niqqud range of docs/HEBREW.md. */
export const NIQQUD_ROWS: readonly (readonly KeyboardKey[])[] = [
  [
    key('\u05B0', 'sheva'),
    key('\u05B4', 'hiriq'),
    key('\u05B5', 'tsere'),
    key('\u05B6', 'segol'),
    key('\u05B7', 'patah'),
    key('\u05B8', 'qamats'),
    key('\u05B9', 'holam'),
  ],
  [
    key('\u05BB', 'qubuts'),
    key('\u05BC', 'dagesh'),
    key('\u05C1', 'shin dot'),
    key('\u05C2', 'sin dot'),
    key('\u05B1', 'hataf segol'),
    key('\u05B2', 'hataf patah'),
    key('\u05B3', 'hataf qamats'),
  ],
];

export const MAQAF: KeyboardKey = key('\u05BE', 'maqaf');

/** Text and selection; offsets are UTF-16 as in selectionStart and selectionEnd. */
export interface TextEdit {
  value: string;
  start: number;
  end: number;
}

function clamp(edit: TextEdit): { start: number; end: number } {
  const len = edit.value.length;
  const bound = (n: number): number => (Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), 0), len) : n > 0 ? len : 0);
  const a = bound(edit.start);
  const b = bound(edit.end);
  return a <= b ? { start: a, end: b } : { start: b, end: a };
}

/** Replaces the selection with `text` and collapses the caret right after it. */
export function insertText(edit: TextEdit, text: string): TextEdit {
  const { start, end } = clamp(edit);
  const caret = start + text.length;
  return { value: edit.value.slice(0, start) + text + edit.value.slice(end), start: caret, end: caret };
}

/** Deletes the selection, or else the one code point before the caret. */
export function deleteBackward(edit: TextEdit): TextEdit {
  const { start, end } = clamp(edit);
  let from = start;
  if (start === end) {
    if (start === 0) return { value: edit.value, start: 0, end: 0 };
    const low = edit.value.charCodeAt(start - 1);
    const high = start >= 2 ? edit.value.charCodeAt(start - 2) : 0;
    const pair = low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff;
    from = start - (pair ? 2 : 1);
  }
  return { value: edit.value.slice(0, from) + edit.value.slice(end), start: from, end: from };
}
