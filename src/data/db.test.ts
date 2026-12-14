import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addLearner,
  addWord,
  countDueReviews,
  db,
  SYNC_CLOCK_KEY,
  subscribeOutbox,
  deleteStory,
  deleteWord,
  dueReviews,
  ensureDefaultLearner,
  getSetting,
  getWord,
  listLearners,
  listRoots,
  listStories,
  listWords,
  newId,
  renameLearner,
  saveReview,
  saveStory,
  searchWords,
  setSetting,
  updateWord,
  wordsByRoot,
} from './db';
import { hasNiqqud } from '../domain/hebrew';
import { newReviewState } from '../domain/srs';
import type { Story, WordInput } from '../domain/types';

const START = new Date('2026-12-11T12:00:00.000Z');
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Hebrew test words (original, with full niqqud).
const KATAV = 'כָּתַב'; // he wrote
const MIKHTAV = 'מִכְתָּב'; // letter
const MELEKH = 'מֶלֶךְ'; // king
const SEFER = 'סֵפֶר'; // book
const SIFRIYA = 'סִפְרִיָּה'; // library
const SHALOM = 'שָׁלוֹם'; // peace, hello
const LAMAD = 'לָמַד'; // he learned
const SOFER = 'סוֹפֵר'; // scribe

/** Moves the fake clock forward so timestamps are strictly ordered. */
function tick(ms = 1000): void {
  vi.setSystemTime(new Date(Date.now() + ms));
}

function input(hebrew: string, english: string, overrides: Partial<WordInput> = {}): WordInput {
  return { hebrew, english, partOfSpeech: 'noun', tags: [], ...overrides };
}

function story(learnerId: string, id: string, createdAt: string): Story {
  return {
    id,
    learnerId,
    title: `Story ${id}`,
    lines: [{ hebrew: SHALOM, english: 'Hello', wordIds: [], marks: [] }],
    wordIds: [],
    source: 'template',
    createdAt,
  };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('database schema', () => {
  it('is the Dexie database "shoresh" version 2 with exactly the documented tables and indexes', () => {
    expect(db.name).toBe('shoresh');
    expect(db.verno).toBe(2);
    const schema = Object.fromEntries(
      db.tables.map((t) => [
        t.name,
        [t.schema.primKey.name, ...t.schema.indexes.map((i) => i.name)].sort(),
      ]),
    );
    expect(schema).toEqual({
      learners: ['id'],
      words: ['[learnerId+root]', 'id', 'learnerId', 'root', 'searchKey', 'updatedAt'],
      reviews: ['[learnerId+dueAt]', 'dueAt', 'id', 'learnerId', 'wordId'],
      stories: ['createdAt', 'id', 'learnerId'],
      settings: ['key'],
      outbox: ['key'],
    });
  });

  it('upgrades a version 1 database to version 2 with every row unchanged', async () => {
    db.close();
    await Dexie.delete('shoresh');
    const old = new Dexie('shoresh');
    old.version(1).stores({
      learners: 'id',
      words: 'id, learnerId, searchKey, root, [learnerId+root], updatedAt',
      reviews: 'id, learnerId, wordId, dueAt, [learnerId+dueAt]',
      stories: 'id, learnerId, createdAt',
      settings: 'key',
    });
    const learner = { id: 'l1', name: 'Me', createdAt: START.toISOString() };
    const word = {
      ...input(MELEKH, 'king'),
      id: 'w1',
      learnerId: 'l1',
      searchKey: 'מלכ',
      createdAt: START.toISOString(),
      updatedAt: START.toISOString(),
    };
    const review = newReviewState('l1', 'w1', 'he-en', START);
    const st = story('l1', 's1', START.toISOString());
    await old.table('learners').put(learner);
    await old.table('words').put(word);
    await old.table('reviews').put(review);
    await old.table('stories').put(st);
    await old.table('settings').put({ key: 'activeLearnerId', value: 'l1' });
    old.close();

    await db.open();
    expect(db.verno).toBe(2);
    expect(await db.learners.toArray()).toEqual([learner]);
    expect(await db.words.toArray()).toEqual([word]);
    expect(await db.reviews.toArray()).toEqual([review]);
    expect(await db.stories.toArray()).toEqual([st]);
    expect(await getSetting('activeLearnerId', '')).toBe('l1');
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('newId', () => {
  it('uses crypto.randomUUID when it is available', () => {
    const randomUUID = vi.fn(() => '11111111-1111-4111-8111-111111111111');
    vi.stubGlobal('crypto', { randomUUID, getRandomValues: () => new Uint8Array(16) });
    expect(newId()).toBe('11111111-1111-4111-8111-111111111111');
    expect(randomUUID).toHaveBeenCalledTimes(1);
  });

  it('falls back to a v4 UUID from getRandomValues when crypto.randomUUID is missing (insecure context)', () => {
    const real = globalThis.crypto;
    const getRandomValues = vi.fn((a: Uint8Array<ArrayBuffer>) => real.getRandomValues(a));
    vi.stubGlobal('crypto', { getRandomValues });
    expect((globalThis.crypto as Partial<Crypto>).randomUUID).toBeUndefined();
    const a = newId();
    const b = newId();
    expect(a).toMatch(UUID_V4);
    expect(b).toMatch(UUID_V4);
    expect(a).not.toBe(b);
    expect(getRandomValues).toHaveBeenCalledTimes(2);
  });

  it('falls back to Math.random when there is no Web Crypto at all', () => {
    vi.stubGlobal('crypto', undefined);
    const ids = new Set(Array.from({ length: 50 }, () => newId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(UUID_V4);
  });

  it('lets addWord and addLearner work when crypto.randomUUID is missing', async () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array<ArrayBuffer>) => real.getRandomValues(a) });
    const learner = await addLearner('Dana');
    const word = await addWord(learner.id, input(SEFER, 'book'));
    expect(learner.id).toMatch(UUID_V4);
    expect(word.id).toMatch(UUID_V4);
    expect(await getWord(word.id)).toEqual(word);
    expect(await db.reviews.where('wordId').equals(word.id).count()).toBe(2);
  });
});

describe('learners', () => {
  it('ensureDefaultLearner creates "Me" when no learner exists, and returns it again afterwards', async () => {
    expect(await listLearners()).toEqual([]);
    const created = await ensureDefaultLearner();
    expect(created.name).toBe('Me');
    expect(created.createdAt).toBe(START.toISOString());
    tick();
    expect(await ensureDefaultLearner('Other')).toEqual(created);
    expect(await listLearners()).toEqual([created]);
  });

  it('ensureDefaultLearner uses the given name and returns the first learner by createdAt', async () => {
    const custom = await ensureDefaultLearner('Avi');
    expect(custom.name).toBe('Avi');
    await db.learners.clear();
    const later = { id: 'a-later', name: 'Later', createdAt: '2026-12-11T13:00:00.000Z' };
    const earlier = { id: 'z-earlier', name: 'Earlier', createdAt: '2026-12-10T09:00:00.000Z' };
    await db.learners.bulkAdd([later, earlier]);
    expect(await ensureDefaultLearner()).toEqual(earlier);
    expect(await db.learners.count()).toBe(2);
  });

  it('two concurrent ensureDefaultLearner calls (React StrictMode) create only one learner', async () => {
    expect(await db.learners.count()).toBe(0);
    const [a, b] = await Promise.all([ensureDefaultLearner(), ensureDefaultLearner()]);
    expect(a).toEqual(b);
    expect(await db.learners.count()).toBe(1);
  });

  it('addLearner, renameLearner and listLearners (oldest first)', async () => {
    const first = await addLearner('Me');
    tick();
    const second = await addLearner('Dana');
    expect(second.id).not.toBe(first.id);
    await renameLearner(first.id, 'Avi');
    expect(await listLearners()).toEqual([{ ...first, name: 'Avi' }, second]);
  });
});

describe('settings', () => {
  it('returns the fallback for a missing key, then the stored value', async () => {
    expect(await getSetting('niqqud', true)).toBe(true);
    await setSetting('niqqud', false);
    expect(await getSetting('niqqud', true)).toBe(false);
    await setSetting('activeLearnerId', 'learner-2');
    expect(await getSetting<string | null>('activeLearnerId', null)).toBe('learner-2');
    await setSetting('activeLearnerId', 'learner-3');
    expect(await getSetting<string | null>('activeLearnerId', null)).toBe('learner-3');
  });
});

describe('addWord', () => {
  it('stores Hebrew exactly as typed (niqqud kept) and normalizes only searchKey', async () => {
    const me = await addLearner('Me');
    const word = await addWord(me.id, input(MELEKH, 'king', { transliteration: 'melekh' }));
    const stored = await getWord(word.id);
    expect(hasNiqqud(MELEKH)).toBe(true);
    expect(stored?.hebrew).toBe(MELEKH);
    expect(stored?.searchKey).toBe('מלכ');
    expect(stored).toMatchObject({
      learnerId: me.id,
      english: 'king',
      transliteration: 'melekh',
      createdAt: START.toISOString(),
      updatedAt: START.toISOString(),
    });
  });

  it('parses a given root into bare letters and leaves an invalid or missing root undefined', async () => {
    const me = await addLearner('Me');
    const dotted = await addWord(me.id, input(KATAV, 'wrote', { root: 'כ.ת.ב', partOfSpeech: 'verb' }));
    const finalForm = await addWord(me.id, input(MELEKH, 'king', { root: 'מלך' }));
    const invalid = await addWord(me.id, input(SEFER, 'book', { root: 'ab' }));
    const none = await addWord(me.id, input(SHALOM, 'peace'));
    expect((await getWord(dotted.id))?.root).toBe('כתב');
    expect((await getWord(finalForm.id))?.root).toBe('מלכ');
    expect(await getWord(invalid.id)).not.toHaveProperty('root');
    expect(await getWord(none.id)).not.toHaveProperty('root');
  });

  it('creates two review states from newReviewState, he-en and en-he, due now', async () => {
    const me = await addLearner('Me');
    const word = await addWord(me.id, input(SEFER, 'book'));
    const reviews = await db.reviews.where('wordId').equals(word.id).sortBy('id');
    expect(reviews).toEqual([
      newReviewState(me.id, word.id, 'en-he', START),
      newReviewState(me.id, word.id, 'he-en', START),
    ]);
  });
});

describe('updateWord', () => {
  it('recomputes searchKey and root, keeps id/learnerId/createdAt, and bumps updatedAt', async () => {
    const me = await addLearner('Me');
    const word = await addWord(me.id, input(SEFER, 'book', { root: 'ספר' }));
    tick(5000);
    const updated = await updateWord(word.id, { hebrew: MIKHTAV, english: 'letter', root: 'כ-ת-ב' });
    expect(updated).toEqual({
      ...word,
      hebrew: MIKHTAV,
      english: 'letter',
      searchKey: 'מכתב',
      root: 'כתב',
      updatedAt: new Date(START.getTime() + 5000).toISOString(),
    });
    expect(await getWord(word.id)).toEqual(updated);
  });

  it('keeps the root when the patch has none, clears it when the patch empties it', async () => {
    const me = await addLearner('Me');
    const word = await addWord(me.id, input(SEFER, 'book', { root: 'ספר' }));
    expect((await updateWord(word.id, { notes: 'common' }))?.root).toBe('ספר');
    const cleared = await updateWord(word.id, { root: '' });
    expect(cleared).not.toHaveProperty('root');
    expect(await listRoots(me.id)).toEqual([]);
  });

  it('returns undefined for a missing word', async () => {
    expect(await updateWord('missing', { english: 'x' })).toBeUndefined();
    expect(await db.words.count()).toBe(0);
  });
});

describe('listWords and searchWords', () => {
  async function seed() {
    const me = await addLearner('Me');
    const dana = await addLearner('Dana');
    const katav = await addWord(me.id, input(KATAV, 'he wrote', { transliteration: 'katav', root: 'כתב' }));
    tick();
    const melekh = await addWord(me.id, input(MELEKH, 'King', { transliteration: 'melekh' }));
    tick();
    const plain = await addWord(me.id, input('ספר', 'book', { transliteration: 'sefer' }));
    tick();
    const danasKatav = await addWord(dana.id, input(KATAV, 'he wrote', { transliteration: 'katav' }));
    return { me, dana, katav, melekh, plain, danasKatav };
  }

  it('listWords returns only the learner’s words, most recently updated first', async () => {
    const { me, dana, katav, melekh, plain, danasKatav } = await seed();
    expect(await listWords(me.id)).toEqual([plain, melekh, katav]);
    expect(await listWords(dana.id)).toEqual([danasKatav]);
    tick();
    const touched = await updateWord(katav.id, { notes: 'past tense' });
    expect((await listWords(me.id)).map((w) => w.id)).toEqual([touched?.id, plain.id, melekh.id]);
  });

  it('an empty or blank query returns all of the learner’s words, newest first', async () => {
    const { me, katav, melekh, plain } = await seed();
    expect(await searchWords(me.id, '')).toEqual([plain, melekh, katav]);
    expect(await searchWords(me.id, '   ')).toEqual([plain, melekh, katav]);
  });

  it('ignores niqqud in both directions', async () => {
    const { me, katav, plain } = await seed();
    expect(hasNiqqud(katav.hebrew)).toBe(true);
    expect(await searchWords(me.id, 'כתב')).toEqual([katav]);
    expect(hasNiqqud(plain.hebrew)).toBe(false);
    expect(await searchWords(me.id, SEFER)).toEqual([plain]);
  });

  it('ignores final letters: מלך finds מֶלֶךְ', async () => {
    const { me, melekh } = await seed();
    expect(await searchWords(me.id, 'מלך')).toEqual([melekh]);
    expect(await searchWords(me.id, 'מלכ')).toEqual([melekh]);
  });

  it('matches English and transliteration case-insensitively as substrings', async () => {
    const { me, katav, melekh } = await seed();
    expect(await searchWords(me.id, 'king')).toEqual([melekh]);
    expect(await searchWords(me.id, 'WROTE')).toEqual([katav]);
    expect(await searchWords(me.id, 'Kat')).toEqual([katav]);
    expect(await searchWords(me.id, 'zzz')).toEqual([]);
  });

  it('never returns another learner’s words', async () => {
    const { me, dana, katav, danasKatav } = await seed();
    expect(await searchWords(me.id, 'katav')).toEqual([katav]);
    expect(await searchWords(dana.id, 'כתב')).toEqual([danasKatav]);
    expect(await searchWords(dana.id, 'king')).toEqual([]);
  });
});

describe('deleteWord', () => {
  it('deletes the word and cascades to its reviews only', async () => {
    const me = await addLearner('Me');
    const keep = await addWord(me.id, input(SEFER, 'book'));
    const gone = await addWord(me.id, input(SHALOM, 'peace'));
    expect(await db.reviews.where('wordId').equals(gone.id).count()).toBe(2);
    await deleteWord(gone.id);
    expect(await getWord(gone.id)).toBeUndefined();
    expect(await db.reviews.where('wordId').equals(gone.id).count()).toBe(0);
    expect(await getWord(keep.id)).toEqual(keep);
    expect(await db.reviews.where('wordId').equals(keep.id).count()).toBe(2);
  });
});

describe('roots', () => {
  it('wordsByRoot and listRoots group a learner’s words by root, count desc then root', async () => {
    // Fixed ids, handed out in call order, so the primary-key order is deterministic:
    // מלכ's word (w-10) sorts before למד's word (w-90), the reverse of root order.
    const ids = [
      'learner-me',
      'learner-dana',
      'w-50', // katav כתב
      'w-60', // mikhtav כתב
      'w-30', // sefer ספר
      'w-10', // melekh מלכ
      'w-90', // lamad למד
      'w-40', // sifriya ספר
      'w-20', // sofer ספר
      'w-70', // shalom (no root)
      'w-80', // Dana's sifriya ספר
      'w-85', // Dana's sefer ספר
    ];
    const randomUUID = vi.fn(() => {
      const id = ids.shift();
      if (id === undefined) throw new Error('test ran out of fixed ids');
      return id;
    });
    vi.stubGlobal('crypto', { randomUUID, getRandomValues: (a: Uint8Array<ArrayBuffer>) => a });

    const me = await addLearner('Me');
    const dana = await addLearner('Dana');
    const katav = await addWord(me.id, input(KATAV, 'he wrote', { root: 'כתב' }));
    tick();
    const mikhtav = await addWord(me.id, input(MIKHTAV, 'letter', { root: 'כ.ת.ב' }));
    tick();
    const sefer = await addWord(me.id, input(SEFER, 'book', { root: 'ספר' }));
    tick();
    const melekh = await addWord(me.id, input(MELEKH, 'king', { root: 'מלך' }));
    tick();
    const lamad = await addWord(me.id, input(LAMAD, 'he learned', { root: 'ל.מ.ד', partOfSpeech: 'verb' }));
    tick();
    const sifriya = await addWord(me.id, input(SIFRIYA, 'library', { root: 'ספר' }));
    tick();
    const sofer = await addWord(me.id, input(SOFER, 'scribe', { root: 'ספר' }));
    tick();
    await addWord(me.id, input(SHALOM, 'peace'));
    tick();
    await addWord(dana.id, input(SIFRIYA, 'library', { root: 'ספר' }));
    await addWord(dana.id, input(SEFER, 'book', { root: 'ספר' }));

    // Preconditions: the ids are the fixed ones, and both the insertion order and the
    // primary-key order put the count-1 root מלכ before למד (the reverse of root order).
    expect(ids).toEqual([]);
    expect([melekh.id, lamad.id]).toEqual(['w-10', 'w-90']);
    const stored = await db.words.where('learnerId').equals(me.id).toArray();
    const rawRoots = stored.map((w) => w.root).filter((r) => r === 'מלכ' || r === 'למד');
    expect(rawRoots).toEqual(['מלכ', 'למד']);

    // Count order (ספר 3, כתב 2) differs from root order (כתב before ספר), and the
    // count-1 tie is broken by root (למד before מלכ), not by storage order.
    expect(await listRoots(me.id)).toEqual([
      { root: 'ספר', count: 3 },
      { root: 'כתב', count: 2 },
      { root: 'למד', count: 1 },
      { root: 'מלכ', count: 1 },
    ]);
    expect(await listRoots(dana.id)).toEqual([{ root: 'ספר', count: 2 }]);
    expect(await wordsByRoot(me.id, 'כתב')).toEqual([mikhtav, katav]);
    expect(await wordsByRoot(me.id, 'כ־ת־ב')).toEqual([mikhtav, katav]);
    expect(await wordsByRoot(me.id, 'ספר')).toEqual([sofer, sifriya, sefer]);
    expect(await wordsByRoot(me.id, 'שלם')).toEqual([]);
  });
});

describe('reviews', () => {
  it('dueReviews returns the learner’s due states, earliest first, honouring the limit', async () => {
    const me = await addLearner('Me');
    const dana = await addLearner('Dana');
    const sefer = await addWord(me.id, input(SEFER, 'book'));
    const shalom = await addWord(me.id, input(SHALOM, 'peace'));
    await addWord(dana.id, input(MELEKH, 'king'));
    const now = new Date(START.getTime() + 60 * 60 * 1000);

    const early = { ...newReviewState(me.id, shalom.id, 'he-en', START), dueAt: '2026-12-10T08:00:00.000Z' };
    const exactlyNow = { ...newReviewState(me.id, sefer.id, 'en-he', START), dueAt: now.toISOString() };
    const future = {
      ...newReviewState(me.id, shalom.id, 'en-he', START),
      dueAt: new Date(now.getTime() + 1).toISOString(),
    };
    await saveReview(early);
    await saveReview(exactlyNow);
    await saveReview(future);

    const due = await dueReviews(me.id, now);
    expect(due.map((r) => r.id)).toEqual([early.id, `${sefer.id}:he-en`, exactlyNow.id]);
    expect(due.every((r) => r.learnerId === me.id)).toBe(true);
    expect((await dueReviews(me.id, now, 2)).map((r) => r.id)).toEqual([early.id, `${sefer.id}:he-en`]);
    expect(await dueReviews(dana.id, new Date('2026-12-01T00:00:00.000Z'))).toEqual([]);
    expect(await dueReviews(dana.id, now)).toHaveLength(2);
  });

  it('dueReviews returns at most 20 by default', async () => {
    const me = await addLearner('Me');
    for (let i = 0; i < 11; i += 1) {
      await addWord(me.id, input(SEFER, `book ${i}`));
      tick();
    }
    expect(await db.reviews.where('learnerId').equals(me.id).count()).toBe(22);
    expect(await dueReviews(me.id, new Date())).toHaveLength(20);
  });

  it('countDueReviews is zero when nothing is due', async () => {
    const me = await addLearner('Me');
    expect(await countDueReviews(me.id, new Date())).toBe(0);
    const word = await addWord(me.id, input(SEFER, 'book'));
    const future = new Date(Date.now() + 86_400_000).toISOString();
    await saveReview({ ...newReviewState(me.id, word.id, 'he-en', START), dueAt: future });
    await saveReview({ ...newReviewState(me.id, word.id, 'en-he', START), dueAt: future });
    expect(await countDueReviews(me.id, new Date())).toBe(0);
  });

  it('countDueReviews counts every due state, not just the first 20', async () => {
    const me = await addLearner('Me');
    for (let i = 0; i < 11; i += 1) {
      await addWord(me.id, input(SEFER, `book ${i}`));
      tick();
    }
    const now = new Date(Date.now() + 1000);
    expect(await dueReviews(me.id, now)).toHaveLength(20);
    expect(await countDueReviews(me.id, now)).toBe(22);
  });

  it('countDueReviews leaves out another learner', async () => {
    const me = await addLearner('Me');
    const dana = await addLearner('Dana');
    await addWord(me.id, input(SEFER, 'book'));
    await addWord(dana.id, input(MELEKH, 'king'));
    await addWord(dana.id, input(SHALOM, 'peace'));
    const now = new Date(Date.now() + 1000);
    expect(await countDueReviews(me.id, now)).toBe(2);
    expect(await countDueReviews(dana.id, now)).toBe(4);
  });

  it('countDueReviews counts a card due exactly at now and not one a millisecond later', async () => {
    const me = await addLearner('Me');
    const word = await addWord(me.id, input(SEFER, 'book'));
    const now = new Date('2026-12-11T13:00:00.000Z');
    await saveReview({ ...newReviewState(me.id, word.id, 'he-en', START), dueAt: now.toISOString() });
    await saveReview({ ...newReviewState(me.id, word.id, 'en-he', START), dueAt: new Date(now.getTime() + 1).toISOString() });
    expect(await countDueReviews(me.id, now)).toBe(1);
    expect(await countDueReviews(me.id, now)).toBe((await dueReviews(me.id, now)).length);
  });

  it('saveReview replaces the row with the same id', async () => {
    const me = await addLearner('Me');
    const word = await addWord(me.id, input(SEFER, 'book'));
    const state = { ...newReviewState(me.id, word.id, 'he-en', START), repetitions: 3, intervalDays: 7 };
    await saveReview(state);
    expect(await db.reviews.get(state.id)).toEqual(state);
    expect(await db.reviews.where('wordId').equals(word.id).count()).toBe(2);
  });
});

describe('stories', () => {
  it('listStories returns the learner’s stories newest first; saveStory upserts; deleteStory removes', async () => {
    const me = await addLearner('Me');
    const dana = await addLearner('Dana');
    const older = story(me.id, 's1', '2026-12-01T10:00:00.000Z');
    const newer = story(me.id, 's2', '2026-12-05T10:00:00.000Z');
    const danas = story(dana.id, 's3', '2026-12-09T10:00:00.000Z');
    await saveStory(older);
    await saveStory(newer);
    await saveStory(danas);
    expect(await listStories(me.id)).toEqual([newer, older]);
    expect(await listStories(dana.id)).toEqual([danas]);

    const renamed = { ...older, title: 'Renamed' };
    await saveStory(renamed);
    expect(await listStories(me.id)).toEqual([newer, renamed]);

    await deleteStory(newer.id);
    expect(await listStories(me.id)).toEqual([renamed]);
    expect(await listStories(dana.id)).toEqual([danas]);
  });
});

describe('outbox', () => {
  async function keys(): Promise<string[]> {
    return (await db.outbox.toArray()).map((r) => r.key).sort();
  }

  async function reset(): Promise<void> {
    await db.outbox.clear();
  }

  it('ensureDefaultLearner records the created learner once, and nothing when one exists', async () => {
    const me = await ensureDefaultLearner();
    expect(await keys()).toEqual([`learners:${me.id}`]);
    await reset();
    await ensureDefaultLearner();
    expect(await keys()).toEqual([]);
  });

  it('addLearner records the learner; a failing add leaves no row', async () => {
    const a = await addLearner('A');
    expect(await keys()).toEqual([`learners:${a.id}`]);
    await reset();
    vi.spyOn(db.learners, 'add').mockRejectedValueOnce(new Error('disk full'));
    await expect(addLearner('B')).rejects.toThrow('disk full');
    expect(await keys()).toEqual([]);
  });

  it('renameLearner records the learner, and nothing for a missing one', async () => {
    const a = await addLearner('A');
    await reset();
    await renameLearner('nope', 'X');
    expect(await keys()).toEqual([]);
    await renameLearner(a.id, 'B');
    expect(await keys()).toEqual([`learners:${a.id}`]);
  });

  it('addWord records the word and both review states; a failing review add leaves none', async () => {
    const me = await addLearner('Me');
    await reset();
    const w = await addWord(me.id, input(MELEKH, 'king'));
    expect(await keys()).toEqual([`reviews:${w.id}:en-he`, `reviews:${w.id}:he-en`, `words:${w.id}`].sort());
    await reset();
    vi.spyOn(db.reviews, 'bulkAdd').mockRejectedValueOnce(new Error('disk full'));
    await expect(addWord(me.id, input(SEFER, 'book'))).rejects.toThrow('disk full');
    expect(await keys()).toEqual([]);
    expect(await db.words.count()).toBe(1);
  });

  it('updateWord records the word, and nothing for a missing one', async () => {
    const me = await addLearner('Me');
    const w = await addWord(me.id, input(MELEKH, 'king'));
    await reset();
    await updateWord('nope', { english: 'x' });
    expect(await keys()).toEqual([]);
    vi.spyOn(db.words, 'put').mockRejectedValueOnce(new Error('disk full'));
    await expect(updateWord(w.id, { english: 'ruler' })).rejects.toThrow('disk full');
    expect(await keys()).toEqual([]);
    await updateWord(w.id, { english: 'ruler' });
    expect(await keys()).toEqual([`words:${w.id}`]);
  });

  it('deleteWord records the word and each of its reviews as rows whose data is gone', async () => {
    const me = await addLearner('Me');
    const w = await addWord(me.id, input(MELEKH, 'king'));
    await reset();
    vi.spyOn(db.words, 'delete').mockRejectedValueOnce(new Error('disk full'));
    await expect(deleteWord(w.id)).rejects.toThrow('disk full');
    expect(await keys()).toEqual([]);
    expect(await db.reviews.count()).toBe(2);
    await deleteWord(w.id);
    expect(await keys()).toEqual([`reviews:${w.id}:en-he`, `reviews:${w.id}:he-en`, `words:${w.id}`].sort());
    expect(await db.words.count()).toBe(0);
    expect(await db.reviews.count()).toBe(0);
  });

  it('saveReview records the review; a failing put leaves no row', async () => {
    const me = await addLearner('Me');
    const w = await addWord(me.id, input(MELEKH, 'king'));
    await reset();
    const state = (await db.reviews.toArray())[0];
    if (!state) throw new Error('no review');
    vi.spyOn(db.reviews, 'put').mockRejectedValueOnce(new Error('disk full'));
    await expect(saveReview(state)).rejects.toThrow('disk full');
    expect(await keys()).toEqual([]);
    await saveReview(state);
    expect(await keys()).toEqual([`reviews:${state.id}`]);
    expect(state.wordId).toBe(w.id);
  });

  it('saveStory and deleteStory record the story; a failing put leaves no row', async () => {
    const me = await addLearner('Me');
    await reset();
    const st = story(me.id, 's1', START.toISOString());
    vi.spyOn(db.stories, 'put').mockRejectedValueOnce(new Error('disk full'));
    await expect(saveStory(st)).rejects.toThrow('disk full');
    expect(await keys()).toEqual([]);
    await saveStory(st);
    expect(await keys()).toEqual(['stories:s1']);
    await reset();
    await deleteStory('s1');
    expect(await keys()).toEqual(['stories:s1']);
    expect(await db.stories.count()).toBe(0);
    await reset();
    await deleteStory('missing');
    expect(await keys()).toEqual([]);
  });

  it('never records settings', async () => {
    await setSetting('activeLearnerId', 'x');
    expect(await keys()).toEqual([]);
  });

  it('changedAt is the current time, and later than the pending row for the same key', async () => {
    const me = await addLearner('Me');
    const first = (await db.outbox.get(`learners:${me.id}`))?.changedAt;
    expect(first).toBe(START.toISOString());
    await renameLearner(me.id, 'A'); // same clock reading
    const second = (await db.outbox.get(`learners:${me.id}`))?.changedAt as string;
    expect(Date.parse(second)).toBeGreaterThan(Date.parse(first as string));
    tick(5000);
    await renameLearner(me.id, 'B');
    expect((await db.outbox.get(`learners:${me.id}`))?.changedAt).toBe(new Date(Date.now()).toISOString());
  });

  it('an edit with the clock 10 minutes behind the pending row is still later', async () => {
    const me = await addLearner('Me');
    const w = await addWord(me.id, input(MELEKH, 'king'));
    tick(60_000);
    await updateWord(w.id, { english: 'ruler' });
    const before = (await db.outbox.get(`words:${w.id}`))?.changedAt as string;
    tick(-10 * 60_000);
    await updateWord(w.id, { english: 'monarch' });
    const after = (await db.outbox.get(`words:${w.id}`))?.changedAt as string;
    expect(Date.parse(after)).toBeGreaterThan(Date.parse(before));
  });

  it('an edit with the clock behind the newest pushed or applied time is later than it', async () => {
    const me = await addLearner('Me');
    await reset();
    const future = new Date(Date.now() + 3_600_000).toISOString();
    await setSetting(SYNC_CLOCK_KEY, future);
    await renameLearner(me.id, 'A');
    const at = (await db.outbox.get(`learners:${me.id}`))?.changedAt as string;
    expect(Date.parse(at)).toBeGreaterThan(Date.parse(future));
  });

  it('subscribers are called after a local change commits, and stop when unsubscribed', async () => {
    const listener = vi.fn();
    const stop = subscribeOutbox(listener);
    const me = await addLearner('Me');
    expect(listener).toHaveBeenCalledTimes(1);
    await addWord(me.id, input(MELEKH, 'king')); // one transaction, one call
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    await renameLearner(me.id, 'B');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('outbox: forced failures', () => {
  it('ensureDefaultLearner leaves no learner and no outbox row when the add fails', async () => {
    vi.spyOn(db.learners, 'add').mockRejectedValueOnce(new Error('disk full'));
    await expect(ensureDefaultLearner()).rejects.toThrow('disk full');
    expect(await db.outbox.count()).toBe(0);
    expect(await db.learners.count()).toBe(0);
  });

  it('renameLearner leaves the name and the outbox unchanged when the update fails', async () => {
    const a = await addLearner('A');
    await db.outbox.clear();
    vi.spyOn(db.learners, 'update').mockRejectedValueOnce(new Error('disk full'));
    await expect(renameLearner(a.id, 'B')).rejects.toThrow('disk full');
    expect(await db.outbox.count()).toBe(0);
    expect((await db.learners.get(a.id))?.name).toBe('A');
  });

  it('deleteStory keeps the story and adds no outbox row when the delete fails', async () => {
    const me = await addLearner('Me');
    await saveStory(story(me.id, 's1', START.toISOString()));
    await db.outbox.clear();
    vi.spyOn(db.stories, 'delete').mockRejectedValueOnce(new Error('disk full'));
    await expect(deleteStory('s1')).rejects.toThrow('disk full');
    expect(await db.outbox.count()).toBe(0);
    expect(await db.stories.count()).toBe(1);
  });

  it('an extreme stored clock does not make a local save throw', async () => {
    await setSetting(SYNC_CLOCK_KEY, new Date(8.64e15).toISOString());
    const me = await addLearner('Me');
    const row = await db.outbox.get(`learners:${me.id}`);
    expect(Number.isNaN(Date.parse(row?.changedAt as string))).toBe(false);
  });
});
