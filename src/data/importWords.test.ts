import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addLearner, addWord, db, listWords } from './db';
import { planImport, saveImport, type PlannedRow } from './importWords';
import { toSearchKey } from '../domain/hebrew';
import type { ImportRow } from '../domain/importParse';
import type { Word, WordInput } from '../domain/types';

const START = new Date('2026-12-12T12:00:00.000Z');

// Hebrew test words (original, with full niqqud).
const MELEKH = 'מֶלֶךְ'; // king (not in the seed list)
const KELEV = 'כֶּלֶב'; // dog (not in the seed list)
const HATUL = 'חָתוּל'; // cat (not in the seed list)
const SEFER = 'סֵפֶר'; // book (seed: noun, masculine, root ספר)
const LIMED = 'לִמֵּד'; // he taught (seed: verb, pi'el, root למד)

function row(line: number, hebrew: string, english: string, extra: Partial<ImportRow> = {}): ImportRow {
  return { line, hebrew, english, ...extra };
}

function input(hebrew: string, english: string, overrides: Partial<WordInput> = {}): WordInput {
  return { hebrew, english, partOfSpeech: 'noun', tags: [], ...overrides };
}

async function wordsOf(learnerId: string): Promise<Word[]> {
  return db.words.where('learnerId').equals(learnerId).toArray();
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('planImport', () => {
  it('marks rows new, duplicate (existing word) and problem, in input order', async () => {
    const me = await addLearner('Me');
    await addWord(me.id, input(MELEKH, 'king'));

    const plan = await planImport(me.id, [
      row(1, KELEV, 'dog'),
      row(2, MELEKH, 'king'),
      row(3, '', 'orphan meaning', { problem: 'No Hebrew' }),
      row(4, HATUL, 'cat'),
    ]);

    expect(plan.map((r) => [r.line, r.status])).toEqual([
      [1, 'new'],
      [2, 'duplicate'],
      [3, 'problem'],
      [4, 'new'],
    ]);
    expect(plan[0]?.input).toBeDefined();
    expect(plan[1]?.input).toBeUndefined();
    expect(plan[2]?.input).toBeUndefined();
    // The row's own fields are kept on the planned row.
    expect(plan[2]).toMatchObject({ line: 3, english: 'orphan meaning', problem: 'No Hebrew' });
  });

  it('ignores niqqud and final letters when matching an existing word', async () => {
    const me = await addLearner('Me');
    await addWord(me.id, input(MELEKH, 'king'));
    // Preconditions: the pasted forms differ from the stored Hebrew but share its search key.
    expect('מלך').not.toBe(MELEKH);
    expect('מלכ').not.toBe(MELEKH);
    expect(toSearchKey('מלכ')).toBe(toSearchKey(MELEKH));

    const plan = await planImport(me.id, [row(1, 'מלך', 'king'), row(2, 'מלכ', 'king')]);

    expect(plan.map((r) => r.status)).toEqual(['duplicate', 'duplicate']);
  });

  it('marks a repeat of an earlier new row in the same list as duplicate', async () => {
    const me = await addLearner('Me');

    const plan = await planImport(me.id, [
      row(1, KELEV, 'dog'),
      row(2, 'כלב', 'dog (again)'),
      row(3, HATUL, 'cat'),
    ]);

    expect(plan.map((r) => r.status)).toEqual(['new', 'duplicate', 'new']);
  });

  it('does not count an earlier problem row as a duplicate source', async () => {
    const me = await addLearner('Me');

    const plan = await planImport(me.id, [
      row(1, KELEV, '', { problem: 'No English' }),
      row(2, KELEV, 'dog'),
    ]);

    expect(plan.map((r) => r.status)).toEqual(['problem', 'new']);
  });

  it("does not count another learner's identical word as a duplicate", async () => {
    const me = await addLearner('Me');
    const dana = await addLearner('Dana');
    await addWord(dana.id, input(KELEV, 'dog'));

    const plan = await planImport(me.id, [row(1, KELEV, 'dog')]);

    expect(plan[0]?.status).toBe('new');
  });

  it('builds the input from the row fields, with tags defaulting to [] and no source', async () => {
    const me = await addLearner('Me');

    const plan = await planImport(me.id, [
      row(1, HATUL, 'cat', {
        transliteration: 'chatul',
        partOfSpeech: 'noun',
        gender: 'masculine',
        root: 'חתל',
        pattern: 'CaCuC',
        notes: 'a pet',
        tags: ['animals'],
      }),
      row(2, KELEV, 'dog'),
    ]);

    expect(plan[0]?.input).toEqual({
      hebrew: HATUL,
      english: 'cat',
      transliteration: 'chatul',
      partOfSpeech: 'noun',
      gender: 'masculine',
      root: 'חתל',
      pattern: 'CaCuC',
      notes: 'a pet',
      tags: ['animals'],
    });
    // Not in the seed list and no part of speech: defaults to 'other', no seed fill.
    expect(plan[1]?.input).toEqual({ hebrew: KELEV, english: 'dog', partOfSpeech: 'other', tags: [] });
    expect(plan[1]?.input && 'source' in plan[1].input).toBe(false);
  });

  it('fills part of speech, root and gender from the seed list for a noun', async () => {
    const me = await addLearner('Me');

    const plan = await planImport(me.id, [row(1, SEFER, 'book')]);

    expect(plan[0]?.input).toEqual({
      hebrew: SEFER,
      english: 'book',
      partOfSpeech: 'noun',
      root: 'ספר',
      gender: 'masculine',
      tags: [],
    });
  });

  it("fills root and binyan from the seed list for a verb, using the row's part of speech", async () => {
    const me = await addLearner('Me');

    const plan = await planImport(me.id, [
      row(1, LIMED, 'to teach'),
      // Unpointed ספר with part of speech noun picks the seed noun סֵפֶר, not the default verb סָפַר.
      row(2, 'ספר', 'book', { partOfSpeech: 'noun' }),
    ]);

    expect(plan[0]?.input).toMatchObject({ partOfSpeech: 'verb', root: 'למד', binyan: 'piel' });
    expect(plan[1]?.input).toMatchObject({ partOfSpeech: 'noun', root: 'ספר', gender: 'masculine' });
    expect(plan[1]?.input?.binyan).toBeUndefined();
  });

  it('keeps the row’s own root, gender and binyan over the seed values', async () => {
    const me = await addLearner('Me');

    const plan = await planImport(me.id, [
      row(1, SEFER, 'book', { partOfSpeech: 'noun', root: 'ספרר', gender: 'feminine' }),
      row(2, LIMED, 'to teach', { partOfSpeech: 'verb', binyan: 'hifil' }),
    ]);

    expect(plan[0]?.input).toMatchObject({ root: 'ספרר', gender: 'feminine' });
    expect(plan[1]?.input).toMatchObject({ root: 'למד', binyan: 'hifil' });
  });
});

describe('saveImport', () => {
  it('adds only new rows, each with two review states due now', async () => {
    const me = await addLearner('Me');
    await addWord(me.id, input(MELEKH, 'king'));
    const plan = await planImport(me.id, [
      row(1, KELEV, 'dog'),
      row(2, MELEKH, 'king'),
      row(3, '', 'nothing', { problem: 'No Hebrew' }),
      row(4, SEFER, 'book'),
    ]);

    const result = await saveImport(me.id, plan);

    expect(result).toEqual({ added: 2 });
    const words = await wordsOf(me.id);
    expect(words.map((w) => w.hebrew).sort()).toEqual([KELEV, MELEKH, SEFER].sort());
    const sefer = words.find((w) => w.hebrew === SEFER);
    expect(sefer).toMatchObject({ root: 'ספר', gender: 'masculine', partOfSpeech: 'noun', tags: [] });

    for (const hebrew of [KELEV, SEFER]) {
      const word = words.find((w) => w.hebrew === hebrew);
      if (!word) throw new Error(`precondition: ${hebrew} was added`);
      const reviews = await db.reviews.where('wordId').equals(word.id).toArray();
      expect(reviews.map((r) => r.id).sort()).toEqual([`${word.id}:en-he`, `${word.id}:he-en`]);
      for (const review of reviews) {
        expect(review.learnerId).toBe(me.id);
        expect(review.dueAt).toBe(START.toISOString());
      }
    }
    expect(await db.reviews.count()).toBe(6);
  });

  it('stores the source trimmed on every added word', async () => {
    const me = await addLearner('Me');
    const plan = await planImport(me.id, [row(1, KELEV, 'dog'), row(2, HATUL, 'cat')]);

    await saveImport(me.id, plan, '  Pealim  ');

    const words = await wordsOf(me.id);
    expect(words).toHaveLength(2);
    expect(words.map((w) => w.source)).toEqual(['Pealim', 'Pealim']);
  });

  it('omits the source when it is empty or missing', async () => {
    const me = await addLearner('Me');
    const plan = await planImport(me.id, [row(1, KELEV, 'dog')]);
    const dana = await addLearner('Dana');
    const danaPlan = await planImport(dana.id, [row(1, HATUL, 'cat')]);

    await saveImport(me.id, plan, '   ');
    await saveImport(dana.id, danaPlan);

    const [mine] = await wordsOf(me.id);
    const [danas] = await wordsOf(dana.id);
    expect(mine && 'source' in mine).toBe(false);
    expect(danas && 'source' in danas).toBe(false);
  });

  it("adds a word another learner already has and leaves that learner's words unchanged", async () => {
    const me = await addLearner('Me');
    const dana = await addLearner('Dana');
    await addWord(dana.id, input(KELEV, 'dog', { source: 'Duolingo' }));
    const danaBefore = await wordsOf(dana.id);
    const danaReviewsBefore = await db.reviews.where('learnerId').equals(dana.id).toArray();

    const plan = await planImport(me.id, [row(1, KELEV, 'dog')]);
    const result = await saveImport(me.id, plan, 'Pealim');

    expect(result).toEqual({ added: 1 });
    expect(await wordsOf(me.id)).toHaveLength(1);
    expect(await wordsOf(dana.id)).toEqual(danaBefore);
    expect(await db.reviews.where('learnerId').equals(dana.id).toArray()).toEqual(danaReviewsBefore);
  });

  it('re-checks search keys inside the transaction and skips words added since planning', async () => {
    const me = await addLearner('Me');
    const plan = await planImport(me.id, [row(1, KELEV, 'dog'), row(2, HATUL, 'cat')]);
    expect(plan.map((r) => r.status)).toEqual(['new', 'new']);

    // The same word arrives another way (another tab) after the preview was planned.
    await addWord(me.id, input('כלב', 'dog'));
    // Two hand-made new rows with one key: only the first is saved.
    const repeated: PlannedRow[] = [
      ...plan,
      { line: 3, hebrew: 'מלך', english: 'king', status: 'new', input: input('מלך', 'king') },
      { line: 4, hebrew: MELEKH, english: 'king', status: 'new', input: input(MELEKH, 'king') },
    ];

    const result = await saveImport(me.id, repeated);

    expect(result).toEqual({ added: 2 });
    const keys = (await listWords(me.id)).map((w) => w.searchKey).sort();
    expect(keys).toEqual([toSearchKey(HATUL), toSearchKey(KELEV), toSearchKey(MELEKH)].sort());
  });

  it('saves nothing when a failure happens inside the transaction', async () => {
    const me = await addLearner('Me');
    const plan = await planImport(me.id, [row(1, KELEV, 'dog'), row(2, SEFER, 'book'), row(3, HATUL, 'cat')]);
    expect(plan.every((r) => r.status === 'new')).toBe(true);

    // Force the third word's insert to fail after the first two words and their reviews were written.
    const failOnHatul = (_key: unknown, word: Word) => {
      if (word.hebrew === HATUL) throw new Error('forced failure');
    };
    db.words.hook('creating', failOnHatul);
    try {
      await expect(saveImport(me.id, plan, 'Pealim')).rejects.toThrow('forced failure');
    } finally {
      db.words.hook('creating').unsubscribe(failOnHatul);
    }

    expect(await db.words.count()).toBe(0);
    expect(await db.reviews.count()).toBe(0);
    // Without the forced failure the same plan saves every row.
    expect(await saveImport(me.id, plan, 'Pealim')).toEqual({ added: 3 });
    expect(await db.reviews.count()).toBe(6);
  });
});
