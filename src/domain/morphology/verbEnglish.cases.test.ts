// The English of verb forms, case by case. Every expected string is written by hand.

import { describe, expect, it } from 'vitest';
import { FORM_SLOTS, type FormSlot } from './types';
import { verbFormEnglish } from './verbEnglish';

const TO_WRITE: Readonly<Record<FormSlot, string>> = {
  infinitive: 'to write',
  presentMs: 'writes / write',
  presentFs: 'writes / write',
  presentMp: 'write',
  presentFp: 'write',
  past1s: 'I wrote',
  past2ms: 'you wrote',
  past2fs: 'you wrote',
  past3ms: 'he wrote',
  past3fs: 'she wrote',
  past1p: 'we wrote',
  past2mp: 'you wrote',
  past2fp: 'you wrote',
  past3p: 'they wrote',
  future1s: 'I will write',
  future2ms: 'you will write',
  future2fs: 'you will write',
  future3ms: 'he will write',
  future3fs: 'she will write',
  future1p: 'we will write',
  future2mp: 'you will write',
  future3mp: 'they will write',
  future2fp: 'you will write',
  future3fp: 'they will write',
  imperativeMs: 'write!',
  imperativeFs: 'write!',
  imperativeP: 'write!',
  imperativeFp: 'write!',
};

type Case = readonly [FormSlot, string, string];

const each = (cases: readonly Case[]) =>
  it.each(cases)('%s of "%s" is "%s"', (slot, meaning, expected) => {
    expect(verbFormEnglish(slot, meaning)).toBe(expected);
  });

describe('every slot of "to write"', () => {
  it('has a row for each of the 28 slots', () => {
    expect(FORM_SLOTS).toHaveLength(28);
    expect(Object.keys(TO_WRITE).sort()).toEqual([...FORM_SLOTS].sort());
  });
  it.each([...FORM_SLOTS])('%s', (slot) => {
    expect(verbFormEnglish(slot, 'to write')).toBe(TO_WRITE[slot]);
  });
});

describe('irregular heads', () => {
  each([
    ['past3ms', 'to go', 'he went'],
    ['presentMs', 'to go', 'goes / go'],
    ['past1s', 'to sit', 'I sat'],
    ['past1s', 'to eat', 'I ate'],
    ['past1s', 'to break', 'I broke'],
    ['past1s', 'to have', 'I had'],
    ['presentMs', 'to have', 'has / have'],
    ['past1s', 'to do', 'I did'],
    ['presentMs', 'to do', 'does / do'],
  ]);
});

describe('regular rules', () => {
  each([
    ['past1s', 'to love', 'I loved'],
    ['past1s', 'to try', 'I tried'],
    ['presentMs', 'to try', 'tries / try'],
    ['past1s', 'to stop', 'I stopped'],
    ['past1s', 'to plan', 'I planned'],
    ['past1s', 'to visit', 'I visited'],
    ['past1s', 'to open', 'I opened'],
    ['presentMs', 'to watch', 'watches / watch'],
    ['presentMs', 'to fix', 'fixes / fix'],
  ]);
});

describe('the passive "to be written"', () => {
  each([
    ['past1s', 'to be written', 'I was written'],
    ['past2ms', 'to be written', 'you were written'],
    ['past3ms', 'to be written', 'he was written'],
    ['past3fs', 'to be written', 'she was written'],
    ['past1p', 'to be written', 'we were written'],
    ['past2mp', 'to be written', 'you were written'],
    ['past3p', 'to be written', 'they were written'],
    ['presentMs', 'to be written', 'is / am / are written'],
    ['presentFs', 'to be written', 'is / am / are written'],
    ['presentMp', 'to be written', 'are written'],
    ['future1s', 'to be written', 'I will be written'],
    ['future3fs', 'to be written', 'she will be written'],
    ['imperativeMs', 'to be written', 'be written!'],
    ['imperativeP', 'to be written', 'be written!'],
  ]);
});

describe('reflexive and possessive words', () => {
  each([
    ['past1s', 'to dress oneself', 'I dressed myself'],
    ['past2mp', 'to dress oneself', 'you dressed yourselves'],
    ['past3p', 'to dress oneself', 'they dressed themselves'],
    ['presentMs', 'to dress oneself', 'dresses oneself / dress oneself'],
    ['imperativeMs', 'to dress oneself', 'dress yourself!'],
    ['imperativeP', 'to dress oneself', 'dress yourselves!'],
    ['past3fs', "to raise one's hand", 'she raised her hand'],
  ]);
});

describe('senses', () => {
  each([
    ['past1s', 'to read; to call', 'I read; I called'],
    ['past1s', 'to learn, to study', 'I learned, I studied'],
    ['past1s', 'to write (a letter)', 'I wrote (a letter)'],
    ['past1s', 'to dress, wear', 'I dressed, I wore'],
  ]);
});

describe('meanings that are not verbs', () => {
  it.each(['', '  ', 'book', 'must; to have to'])('gives null in every slot for "%s"', (meaning) => {
    expect(FORM_SLOTS.map((slot) => verbFormEnglish(slot, meaning))).toEqual(Array(28).fill(null));
  });
});
