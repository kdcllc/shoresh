import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addLearner, addWord, db, listLearners, listStories, listWords, saveReview, saveStory, searchWords } from './db';
import { exportLearner, importLearner } from './exportImport';
import { grade } from '../domain/srs';
import type { ExportFile, Story } from '../domain/types';

const START = new Date('2026-12-11T12:00:00.000Z');

const KATAV = 'כָּתַב'; // he wrote
const MELEKH = 'מֶלֶךְ'; // king
const SEFER = 'סֵפֶר'; // book

async function resetDb(): Promise<void> {
  await db.delete();
  await db.open();
}

function story(learnerId: string, id: string): Story {
  return {
    id,
    learnerId,
    title: 'The king writes',
    lines: [{ hebrew: `הַ${MELEKH} ${KATAV}`, english: 'The king wrote', wordIds: [], marks: [MELEKH, KATAV] }],
    wordIds: [],
    source: 'template',
    createdAt: START.toISOString(),
  };
}

/** Two learners; returns the first learner's id after adding words, a graded review and a story. */
async function seedTwoLearners() {
  const me = await addLearner('Me');
  const dana = await addLearner('Dana');
  const katav = await addWord(me.id, input(KATAV, 'he wrote', 'כתב'));
  await addWord(me.id, input(MELEKH, 'king', 'מלך'));
  await addWord(dana.id, input(SEFER, 'book', 'ספר'));
  const review = await db.reviews.get(`${katav.id}:he-en`);
  if (!review) throw new Error('precondition: addWord created the he-en review');
  await saveReview(grade(review, 'good', START));
  await saveStory(story(me.id, 'story-me'));
  await saveStory(story(dana.id, 'story-dana'));
  return { me, dana };
}

function input(hebrew: string, english: string, root: string) {
  return { hebrew, english, root, partOfSpeech: 'noun' as const, tags: ['test'] };
}

function withoutExportedAt(file: ExportFile): Omit<ExportFile, 'exportedAt'> {
  const { exportedAt: _ignored, ...rest } = file;
  void _ignored;
  return rest;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  await resetDb();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('exportLearner', () => {
  it('writes an ExportFile holding only that learner’s rows', async () => {
    const { me, dana } = await seedTwoLearners();
    const file = await exportLearner(me.id);
    expect(file.app).toBe('shoresh');
    expect(file.version).toBe(1);
    expect(file.exportedAt).toBe(START.toISOString());
    expect(file.learner).toEqual(me);
    expect(file.words).toHaveLength(2);
    expect(file.reviews).toHaveLength(4);
    expect(file.stories).toEqual([story(me.id, 'story-me')]);
    for (const row of [...file.words, ...file.reviews, ...file.stories]) expect(row.learnerId).toBe(me.id);
    expect(file.words.map((w) => w.hebrew).sort()).toEqual([KATAV, MELEKH].sort());
    expect((await exportLearner(dana.id)).words.map((w) => w.hebrew)).toEqual([SEFER]);
  });

  it('rejects an unknown learner', async () => {
    await expect(exportLearner('nobody')).rejects.toThrow('Learner not found');
  });
});

describe('importLearner', () => {
  it('round-trips export → JSON → import into an empty database', async () => {
    const { me } = await seedTwoLearners();
    const exported = await exportLearner(me.id);
    const json = JSON.stringify(exported);

    await resetDb();
    expect(await listLearners()).toEqual([]);

    vi.setSystemTime(new Date(START.getTime() + 60_000));
    const result = await importLearner(JSON.parse(json));
    expect(result).toEqual({ learner: me, words: 2, reviews: 4, stories: 1 });
    expect(await listLearners()).toEqual([me]);

    const reExported = await exportLearner(me.id);
    const sortById = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(withoutExportedAt({
      ...reExported,
      words: sortById(reExported.words),
      reviews: sortById(reExported.reviews),
    })).toEqual(withoutExportedAt({
      ...exported,
      words: sortById(exported.words),
      reviews: sortById(exported.reviews),
    }));

    // Imported rows are fully usable: niqqud kept, search still niqqud-insensitive.
    expect((await searchWords(me.id, 'מלך')).map((w) => w.hebrew)).toEqual([MELEKH]);
    expect(await listStories(me.id)).toEqual([story(me.id, 'story-me')]);
  });

  it('replaces the existing learner with the same id and upserts rows without touching other learners', async () => {
    const { me, dana } = await seedTwoLearners();
    const exported = await exportLearner(me.id);
    const edited: ExportFile = {
      ...exported,
      learner: { ...exported.learner, name: 'Me (laptop)' },
      words: exported.words.map((w) => ({ ...w, notes: 'from laptop' })),
    };
    const result = await importLearner(edited);
    expect(result.learner.name).toBe('Me (laptop)');
    const learners = await listLearners();
    expect(learners).toHaveLength(2);
    expect(learners).toEqual(expect.arrayContaining([{ ...me, name: 'Me (laptop)' }, dana]));
    expect((await listWords(me.id)).map((w) => w.notes)).toEqual(['from laptop', 'from laptop']);
    expect(await listWords(dana.id)).toHaveLength(1);
    expect(await db.words.count()).toBe(3);
  });

  it.each([
    ['null', null],
    ['a string', 'shoresh'],
    ['an array', []],
    ['another app', { app: 'duolingo', version: 1, learner: {}, words: [], reviews: [], stories: [] }],
    ['a missing app', { version: 1 }],
  ])('throws "Not a Shoresh export file" for %s', async (_label, file) => {
    await expect(importLearner(file)).rejects.toThrow(new Error('Not a Shoresh export file'));
  });

  it.each([
    ['version 2', 2],
    ['version "1"', '1'],
    ['a missing version', undefined],
  ])('throws "Unsupported export version" for %s', async (_label, version) => {
    const { me } = await seedTwoLearners();
    const file = { ...(await exportLearner(me.id)), version };
    await expect(importLearner(file)).rejects.toThrow(new Error('Unsupported export version'));
  });

  it.each([
    ['words is not an array', { words: {} }],
    ['reviews is missing', { reviews: undefined }],
    ['stories is null', { stories: null }],
    ['the learner is missing', { learner: undefined }],
    ['the learner has no id', { learner: { name: 'Me', createdAt: START.toISOString() } }],
    ['a word belongs to another learner', { words: [{ id: 'w1', learnerId: 'someone-else' }] }],
    ['a review has no id', { reviews: [{ learnerId: 'L1' }] }],
  ])('throws "Not a Shoresh export file" when %s, writing nothing', async (_label, patch) => {
    const file = {
      app: 'shoresh',
      version: 1,
      exportedAt: START.toISOString(),
      learner: { id: 'L1', name: 'Me', createdAt: START.toISOString() },
      words: [],
      reviews: [],
      stories: [],
      ...patch,
    };
    await expect(importLearner(file)).rejects.toThrow(new Error('Not a Shoresh export file'));
    expect(await db.learners.count()).toBe(0);
  });
});

describe('outbox', () => {
  it('importLearner records the learner and every imported row; the export holds no outbox rows', async () => {
    await resetDb();
    const me = await addLearner('Me');
    await addWord(me.id, { hebrew: SEFER, english: 'book', partOfSpeech: 'noun', tags: [] });
    await saveStory(story(me.id, 's1'));
    const file = await exportLearner(me.id);
    expect(Object.keys(file).sort()).toEqual(['app', 'exportedAt', 'learner', 'reviews', 'stories', 'version', 'words']);
    await db.outbox.clear();
    await importLearner(file);
    const keys = (await db.outbox.toArray()).map((r) => r.key).sort();
    const expected = [
      `learners:${me.id}`,
      ...file.words.map((w) => `words:${w.id}`),
      ...file.reviews.map((r) => `reviews:${r.id}`),
      'stories:s1',
    ].sort();
    expect(keys).toEqual(expected);
  });

  it('a rejected file records nothing, and a failing write rolls the outbox back', async () => {
    await resetDb();
    const me = await addLearner('Me');
    const file = await exportLearner(me.id);
    await db.outbox.clear();
    await expect(importLearner({ ...file, version: 2 })).rejects.toThrow('Unsupported export version');
    vi.spyOn(db.words, 'bulkPut').mockRejectedValueOnce(new Error('disk full'));
    await expect(importLearner(file)).rejects.toThrow('disk full');
    expect(await db.outbox.count()).toBe(0);
  });
});
