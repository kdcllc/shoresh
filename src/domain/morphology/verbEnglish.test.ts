import { describe, expect, it } from 'vitest';
import { ROOT_FAMILIES } from '../seed/rootFamilies';
import { IRREGULAR_THIRD_PERSON, IRREGULAR_VERBS } from './englishVerbs';
import { FORM_SLOTS, type FormSlot } from './types';
import { verbFormEnglish } from './verbEnglish';

const check = (cases: ReadonlyArray<readonly [FormSlot, string, string]>) => {
  for (const [slot, meaning, expected] of cases) {
    expect(verbFormEnglish(slot, meaning), `${slot} of "${meaning}"`).toBe(expected);
  }
};

describe('verbFormEnglish', () => {
  it('splits senses and keeps separators and parentheses', () => {
    check([
      ['past1s', 'to write; to compose', 'I wrote; I composed'],
      ['past1s', 'to read; to call', 'I read; I called'],
      ['past1s', 'to learn, to study', 'I learned, I studied'],
      ['past1s', 'to dress, wear', 'I dressed, I wore'],
      ['past1s', 'to write (a letter)', 'I wrote (a letter)'],
      ['past1s', 'to hide (from me, you; him)', 'I hid (from me, you; him)'],
      ['past3ms', 'to take care of', 'he took care of'],
      ['past1s', 'to write;;', 'I wrote'],
      ['past1s', '  To   write ;  to  compose ', 'I wrote; I composed'],
    ]);
  });

  it('writes each slot', () => {
    check([
      ['infinitive', 'to learn, to study', 'to learn, to study'],
      ['infinitive', 'to dress, wear', 'to dress, to wear'],
      ['past1s', 'to write', 'I wrote'],
      ['past2fp', 'to write', 'you wrote'],
      ['past3p', 'to write', 'they wrote'],
      ['future3ms', 'to write', 'he will write'],
      ['future1p', 'to write', 'we will write'],
      ['future3fp', 'to write', 'they will write'],
      ['presentMs', 'to write', 'writes / write'],
      ['presentFs', 'to go', 'goes / go'],
      ['presentMs', 'to watch', 'watches / watch'],
      ['presentMs', 'to try', 'tries / try'],
      ['presentMs', 'to have', 'has / have'],
      ['presentMs', 'to kiss', 'kisses / kiss'],
      ['presentMs', 'to fix', 'fixes / fix'],
      ['presentMs', 'to buzz', 'buzzes / buzz'],
      ['presentMs', 'to echo', 'echoes / echo'],
      ['presentMs', 'to play', 'plays / play'],
      ['presentMp', 'to write', 'write'],
      ['presentFp', 'to write', 'write'],
      ['imperativeMs', 'to read; to call', 'read!; call!'],
    ]);
  });

  it('handles "be"', () => {
    check([
      ['past1s', 'to be written', 'I was written'],
      ['past3fs', 'to be written', 'she was written'],
      ['past2ms', 'to be written', 'you were written'],
      ['past1p', 'to be written', 'we were written'],
      ['past3p', 'to be written', 'they were written'],
      ['presentMs', 'to be written', 'is / am / are written'],
      ['presentMp', 'to be written', 'are written'],
      ['future3ms', 'to be written', 'he will be written'],
      ['imperativeMs', 'to be written', 'be written!'],
    ]);
  });

  it('turns reflexive words to the person', () => {
    check([
      ['past1s', 'to wash oneself', 'I washed myself'],
      ['past2fs', 'to wash oneself', 'you washed yourself'],
      ['past3ms', 'to wash oneself', 'he washed himself'],
      ['past3fs', 'to wash oneself', 'she washed herself'],
      ['future1p', 'to wash oneself', 'we will wash ourselves'],
      ['future2mp', 'to wash oneself', 'you will wash yourselves'],
      ['future3fp', 'to wash oneself', 'they will wash themselves'],
      ['presentMs', 'to wash oneself', 'washes oneself / wash oneself'],
      ['infinitive', 'to wash oneself', 'to wash oneself'],
      ['imperativeFs', 'to wash oneself', 'wash yourself!'],
      ['imperativeFp', 'to wash oneself', 'wash yourselves!'],
      ['past3fs', "to do one's work", 'she did her work'],
      ['future3mp', 'to make one’s home', 'they will make their home'],
      ['presentMp', "to do one's work", "do one's work"],
      ['imperativeP', "to do one's work", 'do your work!'],
    ]);
  });

  it('forms the regular past', () => {
    check([
      ['past1s', 'to love', 'I loved'],
      ['past1s', 'to try', 'I tried'],
      ['past1s', 'to stop', 'I stopped'],
      ['past1s', 'to plan', 'I planned'],
      ['past1s', 'to work', 'I worked'],
      ['past1s', 'to visit', 'I visited'],
      ['past1s', 'to open', 'I opened'],
      ['past1s', 'to fix', 'I fixed'],
      ['past1s', 'to play', 'I played'],
      ['past1s', 'to row', 'I rowed'],
    ]);
  });

  it.each(['', '   ', 'book', 'must; to have to'])('gives null for "%s"', (meaning) => {
    for (const slot of FORM_SLOTS) expect(verbFormEnglish(slot, meaning)).toBeNull();
  });

  it('handles every slot', () => {
    expect(FORM_SLOTS).toHaveLength(28);
    for (const slot of FORM_SLOTS) expect(verbFormEnglish(slot, 'to write')).toContain('wr');
  });

  it('holds at least 150 irregular verbs', () => {
    expect(Object.keys(IRREGULAR_VERBS).length).toBeGreaterThanOrEqual(150);
    expect(Object.values(IRREGULAR_VERBS).filter(({ past }) => !past)).toEqual([]);
    expect(IRREGULAR_THIRD_PERSON).toEqual({ be: 'is', have: 'has', do: 'does', go: 'goes' });
  });
});

describe('verbFormEnglish on the seed verbs', () => {
  it('gives a past and a future for every seed verb', () => {
    const verbs = ROOT_FAMILIES.flatMap((family) => family.words).filter((word) => word.partOfSpeech === 'verb');
    expect(verbs.length).toBeGreaterThan(40);
    for (const { english } of verbs) {
      expect(verbFormEnglish('past3ms', english), english).not.toBeNull();
      expect(verbFormEnglish('future3ms', english), english).not.toBeNull();
    }
  });

  it.each([
    ['to read; to call', 'I read; I called', 'reads / read; calls / call', 'she will read; she will call'],
    ['to eat', 'I ate', 'eats / eat', 'she will eat'],
    ['to teach', 'I taught', 'teaches / teach', 'she will teach'],
    ['to go, to walk', 'I went, I walked', 'goes / go, walks / walk', 'she will go, she will walk'],
    ['to sit', 'I sat', 'sits / sit', 'she will sit'],
    ['to tell (a story)', 'I told (a story)', 'tells (a story) / tell (a story)', 'she will tell (a story)'],
    ['to be glad, to rejoice', 'I was glad, I rejoiced', 'is / am / are glad, rejoices / rejoice', 'she will be glad, she will rejoice'],
    ['to close (by itself), to be shut', 'I closed (by itself), I was shut', 'closes (by itself) / close (by itself), is / am / are shut', 'she will close (by itself), she will be shut'],
    ['to get help (from), to make use of', 'I got help (from), I made use of', 'gets help (from) / get help (from), makes use of / make use of', 'she will get help (from), she will make use of'],
    ['to reside, to make one’s home', 'I resided, I made my home', 'resides / reside, makes one’s home / make one’s home', 'she will reside, she will make her home'],
    ['to take out; to spend (money)', 'I took out; I spent (money)', 'takes out / take out; spends (money) / spend (money)', 'she will take out; she will spend (money)'],
    ['to travel, to ride', 'I traveled, I rode', 'travels / travel, rides / ride', 'she will travel, she will ride'],
  ])('%s', (meaning, past, present, future) => {
    check([
      ['past1s', meaning, past],
      ['presentMs', meaning, present],
      ['future3fs', meaning, future],
    ]);
  });
});
