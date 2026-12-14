import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncChange } from '../domain/api';
import { newReviewState } from '../domain/srs';
import type { Story, WordInput } from '../domain/types';
import {
  addLearner,
  addWord,
  db,
  getSetting,
  renameLearner,
  saveReview,
  saveStory,
  setSetting,
  SYNC_CLOCK_KEY,
  updateWord,
} from './db';
import {
  applyRemote,
  clearPushed,
  hasPending,
  onOutboxChange,
  queueEverything,
  readOutbox,
  removeOrphans,
  wipeLearningData,
} from './syncStore';

const START = new Date('2026-12-14T12:00:00.000Z');
const MELEKH = 'מֶלֶךְ';
const SEFER = 'סֵפֶר';

function input(hebrew: string, english: string): WordInput {
  return { hebrew, english, partOfSpeech: 'noun', tags: [] };
}

function story(learnerId: string, id: string): Story {
  return {
    id,
    learnerId,
    title: 'T',
    lines: [],
    wordIds: [],
    source: 'template',
    createdAt: START.toISOString(),
  };
}

function iso(offsetMs: number): string {
  return new Date(START.getTime() + offsetMs).toISOString();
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

describe('readOutbox', () => {
  it('sorts parents before children and oldest first, applies the limit after sorting, and carries current rows', async () => {
    const me = await addLearner('Me');
    vi.setSystemTime(iso(1000));
    const w = await addWord(me.id, input(MELEKH, 'king'));
    vi.setSystemTime(iso(2000));
    await saveStory(story(me.id, 's1'));
    vi.setSystemTime(iso(3000));
    await renameLearner(me.id, 'Me2'); // the learner is now the newest change

    const all = await readOutbox(99);
    expect(all.map((c) => c.table)).toEqual(['learners', 'words', 'reviews', 'reviews', 'stories']);
    expect(all[0]?.row).toMatchObject({ id: me.id, name: 'Me2' });
    expect(all[1]).toMatchObject({ id: w.id, row: { english: 'king' } });
    const first = await readOutbox(2);
    expect(first.map((c) => c.table)).toEqual(['learners', 'words']);
  });

  it('gives a null row for a deletion', async () => {
    const me = await addLearner('Me');
    await db.stories.put(story(me.id, 's1'));
    await db.outbox.put({ key: 'stories:s1', table: 'stories', id: 's1', changedAt: iso(0) });
    await db.stories.delete('s1');
    const changes = await readOutbox(10);
    expect(changes.find((c) => c.table === 'stories')).toEqual({
      table: 'stories',
      id: 's1',
      changedAt: iso(0),
      row: null,
    });
  });
});

describe('clearPushed', () => {
  it('removes pushed rows, keeps an edit made during the push, and records the newest pushed time', async () => {
    const me = await addLearner('Me');
    const w = await addWord(me.id, input(MELEKH, 'king'));
    const pushed = await readOutbox(99);
    vi.setSystemTime(iso(5000));
    await updateWord(w.id, { english: 'ruler' }); // edited between readOutbox and clearPushed
    await clearPushed(pushed);
    expect((await db.outbox.toArray()).map((r) => r.key)).toEqual([`words:${w.id}`]);
    const newest = pushed.map((c) => c.changedAt).sort().at(-1);
    expect(await getSetting(SYNC_CLOCK_KEY, '')).toBe(newest);
    expect(await hasPending()).toBe(true);
    await clearPushed(await readOutbox(99));
    expect(await hasPending()).toBe(false);
  });

  it('an edit made with the clock 10 minutes behind is still later than the pushed time', async () => {
    const me = await addLearner('Me');
    vi.setSystemTime(iso(60_000));
    await renameLearner(me.id, 'A');
    const pushed = await readOutbox(99);
    await clearPushed(pushed);
    vi.setSystemTime(iso(-10 * 60_000));
    await renameLearner(me.id, 'B');
    const row = await db.outbox.get(`learners:${me.id}`);
    expect(Date.parse(row?.changedAt as string)).toBeGreaterThan(Date.parse(pushed[0]?.changedAt as string));
  });
});

describe('applyRemote', () => {
  const learnerRow = { id: 'l1', name: 'Remote', createdAt: iso(0) };

  function change(table: SyncChange['table'], id: string, changedAt: string, row: unknown): SyncChange {
    return { table, id, changedAt, row };
  }

  it('puts and deletes rows without writing to the outbox, and counts only real changes', async () => {
    expect(await applyRemote([change('learners', 'l1', iso(10), learnerRow)])).toBe(1);
    expect(await db.learners.get('l1')).toEqual(learnerRow);
    expect(await db.outbox.count()).toBe(0);
    expect(await applyRemote([change('learners', 'l1', iso(20), { ...learnerRow })])).toBe(0);
    expect(await applyRemote([change('learners', 'l1', iso(30), null)])).toBe(1);
    expect(await applyRemote([change('learners', 'l1', iso(40), null)])).toBe(0);
    expect(await db.learners.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });

  it('keeps a row whose outbox change is newer, and removes an outbox row that is older or equal', async () => {
    const me = await addLearner('Me');
    const local = (await db.outbox.get(`learners:${me.id}`))?.changedAt as string;
    // Remote older than the local change: ignored, outbox row stays.
    const older = await applyRemote([change('learners', me.id, iso(-1000), { ...me, name: 'Old' })]);
    expect(older).toBe(0);
    expect((await db.learners.get(me.id))?.name).toBe('Me');
    expect(await db.outbox.get(`learners:${me.id}`)).toBeDefined();
    // Remote equal: applied, outbox row removed.
    expect(await applyRemote([change('learners', me.id, local, { ...me, name: 'Eq' })])).toBe(1);
    expect(await db.outbox.get(`learners:${me.id}`)).toBeUndefined();
    // Remote newer replaces an older pending change.
    await renameLearner(me.id, 'Again');
    const pending = (await db.outbox.get(`learners:${me.id}`))?.changedAt as string;
    const newer = new Date(Date.parse(pending) + 1000).toISOString();
    expect(await applyRemote([change('learners', me.id, newer, { ...me, name: 'New' })])).toBe(1);
    expect(await db.outbox.get(`learners:${me.id}`)).toBeUndefined();
    expect((await db.learners.get(me.id))?.name).toBe('New');
  });

  it('ignores invalid changes: wrong shape, different id, unknown table, bad time', async () => {
    const bad: SyncChange[] = [
      change('learners', 'l1', iso(1), { id: 'l1' }),
      change('learners', 'l1', iso(1), { ...learnerRow, id: 'other' }),
      change('learners', 'l1', iso(1), 'text'),
      change('learners', 'l1', 'not a date', learnerRow),
      change('learners', '', iso(1), { ...learnerRow, id: '' }),
      change('nope' as 'learners', 'l1', iso(1), learnerRow),
      change('reviews', 'r1', iso(1), { id: 'r1', learnerId: 'l1', wordId: 'w', direction: 'sideways' }),
    ];
    expect(await applyRemote(bad)).toBe(0);
    expect(await db.learners.count()).toBe(0);
    expect(await getSetting(SYNC_CLOCK_KEY, 'none')).toBe('none');
    // A valid change next to invalid ones is still applied.
    expect(await applyRemote([...bad, change('learners', 'l1', iso(2), learnerRow)])).toBe(1);
  });

  it('records the newest applied time', async () => {
    await applyRemote([
      change('learners', 'l1', iso(50), learnerRow),
      change('learners', 'l2', iso(90), { ...learnerRow, id: 'l2' }),
    ]);
    expect(await getSetting(SYNC_CLOCK_KEY, '')).toBe(iso(90));
    // A later local edit with a slow clock lands after it.
    vi.setSystemTime(iso(-100_000));
    await renameLearner('l1', 'Renamed');
    const row = await db.outbox.get('learners:l1');
    expect(Date.parse(row?.changedAt as string)).toBeGreaterThan(Date.parse(iso(90)));
  });

  it('is one transaction: a failure part way leaves nothing applied', async () => {
    vi.spyOn(db.words, 'put').mockRejectedValueOnce(new Error('disk full'));
    const word = {
      id: 'w1',
      learnerId: 'l1',
      hebrew: MELEKH,
      searchKey: 'מלכ',
      english: 'king',
      partOfSpeech: 'noun',
      tags: [],
      createdAt: iso(0),
      updatedAt: iso(0),
    };
    await expect(
      applyRemote([change('learners', 'l1', iso(1), learnerRow), change('words', 'w1', iso(2), word)]),
    ).rejects.toThrow('disk full');
    expect(await db.learners.count()).toBe(0);
  });
});

describe('removeOrphans', () => {
  it('deletes reviews without a word and rows without a learner, without outbox rows', async () => {
    const me = await addLearner('Me');
    const w = await addWord(me.id, input(MELEKH, 'king'));
    await saveStory(story(me.id, 's1'));
    await db.outbox.clear();
    await db.reviews.put(newReviewState(me.id, 'ghost-word', 'he-en', START));
    await db.learners.delete(me.id);
    await db.stories.put(story('ghost-learner', 's2'));
    await removeOrphans();
    expect(await db.words.count()).toBe(0);
    expect(await db.reviews.count()).toBe(0);
    expect(await db.stories.count()).toBe(0);
    expect(w.id).toBeDefined();
    expect(await db.outbox.count()).toBe(0);
  });

  it('keeps live rows', async () => {
    const me = await addLearner('Me');
    await addWord(me.id, input(MELEKH, 'king'));
    await saveStory(story(me.id, 's1'));
    expect(await removeOrphans()).toBe(0);
    expect(await db.words.count()).toBe(1);
    expect(await db.reviews.count()).toBe(2);
    expect(await db.stories.count()).toBe(1);
  });

  it('gives a word without reviews new ones without outbox rows, and a later real review replaces them', async () => {
    const me = await addLearner('Me');
    await db.outbox.clear();
    // A pull brings the word before its reviews.
    const word = {
      id: 'w1',
      learnerId: me.id,
      hebrew: SEFER,
      searchKey: 'ספר',
      english: 'book',
      partOfSpeech: 'noun',
      tags: [],
      createdAt: iso(0),
      updatedAt: iso(0),
    };
    await applyRemote([{ table: 'words', id: 'w1', changedAt: iso(10), row: word }]);
    expect(await removeOrphans()).toBe(2);
    expect((await db.reviews.toArray()).map((r) => r.id).sort()).toEqual(['w1:en-he', 'w1:he-en']);
    expect(await db.outbox.count()).toBe(0);

    // The real review arrives in the next pull and replaces the blank one.
    const real = { ...newReviewState(me.id, 'w1', 'he-en', START), repetitions: 7, intervalDays: 30 };
    await applyRemote([{ table: 'reviews', id: 'w1:he-en', changedAt: iso(20), row: real }]);
    expect(await removeOrphans()).toBe(0);
    expect(await db.reviews.get('w1:he-en')).toEqual(real);
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('queueEverything', () => {
  it('queues every row with its own time and never replaces an outbox row that exists', async () => {
    await db.learners.put({ id: 'l1', name: 'Me', createdAt: iso(1000) });
    await db.words.put({
      id: 'w1',
      learnerId: 'l1',
      hebrew: SEFER,
      searchKey: 'ספר',
      english: 'book',
      partOfSpeech: 'noun',
      tags: [],
      createdAt: iso(2000),
      updatedAt: iso(3000),
    });
    await db.reviews.bulkPut([
      { ...newReviewState('l1', 'w1', 'he-en', START), lastReviewedAt: iso(4000) },
      newReviewState('l1', 'w1', 'en-he', START),
    ]);
    await db.stories.put({ ...story('l1', 's1'), createdAt: iso(5000) });
    await db.words.put({
      id: 'w2',
      learnerId: 'l1',
      hebrew: MELEKH,
      searchKey: 'מלכ',
      english: 'king',
      partOfSpeech: 'noun',
      tags: [],
      createdAt: iso(2000),
      updatedAt: 'garbage',
    });
    await db.outbox.put({ key: 'learners:l1', table: 'learners', id: 'l1', changedAt: iso(9999) });

    vi.setSystemTime(iso(60_000));
    await queueEverything();
    const times = Object.fromEntries((await db.outbox.toArray()).map((r) => [r.key, r.changedAt]));
    expect(times).toEqual({
      'learners:l1': iso(9999),
      'words:w1': iso(3000),
      'words:w2': iso(60_000),
      'reviews:w1:he-en': iso(4000),
      'reviews:w1:en-he': iso(2000),
      'stories:s1': iso(5000),
    });
  });
});

describe('hasPending, onOutboxChange and wipeLearningData', () => {
  it('hasPending follows the outbox, and the listener hears local changes only', async () => {
    expect(await hasPending()).toBe(false);
    const listener = vi.fn();
    const stop = onOutboxChange(listener);
    const me = await addLearner('Me');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(await hasPending()).toBe(true);
    await applyRemote([{ table: 'learners', id: 'l9', changedAt: iso(5), row: { id: 'l9', name: 'R', createdAt: iso(0) } }]);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    await renameLearner(me.id, 'X');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('wipeLearningData empties the four tables and the outbox and keeps settings except activeLearnerId', async () => {
    const me = await addLearner('Me');
    await addWord(me.id, input(MELEKH, 'king'));
    await saveStory(story(me.id, 's1'));
    await saveReview((await db.reviews.toArray())[0] as never);
    await setSetting('activeLearnerId', me.id);
    await setSetting('keep', 1);
    await wipeLearningData();
    expect(await db.learners.count()).toBe(0);
    expect(await db.words.count()).toBe(0);
    expect(await db.reviews.count()).toBe(0);
    expect(await db.stories.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    expect(await getSetting('activeLearnerId', 'gone')).toBe('gone');
    expect(await getSetting('keep', 0)).toBe(1);
  });
});

describe('applyRemote: echoes and clock', () => {
  it('applying the JSON round trip of an edited word with cleared optional fields changes nothing', async () => {
    const me = await addLearner('Me');
    const w = await addWord(me.id, { ...input(MELEKH, 'king'), notes: 'n', transliteration: 'melekh', root: 'מלך' });
    await updateWord(w.id, { notes: undefined, transliteration: undefined, root: undefined });
    const stored = await db.words.get(w.id);
    const echoed = JSON.parse(JSON.stringify(stored)) as unknown;
    const stamp = new Date(Date.now() + 60_000).toISOString();
    expect(await applyRemote([{ table: 'words', id: w.id, changedAt: stamp, row: echoed }])).toBe(0);
  });

  it('applying or clearing an older changedAt keeps the newer stored clock', async () => {
    const me = await addLearner('Me');
    await applyRemote([{ table: 'learners', id: 'l9', changedAt: iso(90_000), row: { id: 'l9', name: 'R', createdAt: iso(0) } }]);
    expect(await getSetting(SYNC_CLOCK_KEY, '')).toBe(iso(90_000));
    await applyRemote([{ table: 'learners', id: 'l8', changedAt: iso(10), row: { id: 'l8', name: 'R', createdAt: iso(0) } }]);
    expect(await getSetting(SYNC_CLOCK_KEY, '')).toBe(iso(90_000));
    await clearPushed([{ table: 'learners', id: me.id, changedAt: iso(20), row: null }]);
    expect(await getSetting(SYNC_CLOCK_KEY, '')).toBe(iso(90_000));
  });

  it('an edit made at exactly the stored clock time gets a later changedAt', async () => {
    const me = await addLearner('Me');
    await db.outbox.clear();
    await setSetting(SYNC_CLOCK_KEY, START.toISOString()); // equals the current time
    await renameLearner(me.id, 'X');
    const at = (await db.outbox.get(`learners:${me.id}`))?.changedAt as string;
    expect(Date.parse(at)).toBe(START.getTime() + 1);
  });

  it('an older change later in the same batch does not overwrite a newer one', async () => {
    const row = (name: string) => ({ id: 'l1', name, createdAt: iso(0) });
    const n = await applyRemote([
      { table: 'learners', id: 'l1', changedAt: iso(200), row: row('Newer') },
      { table: 'learners', id: 'l1', changedAt: iso(100), row: row('Older') },
    ]);
    expect(n).toBe(1);
    expect((await db.learners.get('l1'))?.name).toBe('Newer');
  });
});
