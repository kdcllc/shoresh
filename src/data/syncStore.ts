// The on-device side of sync: reading the outbox, applying rows from the server, and
// housekeeping. Rows move between this file and the server only through `SyncChange`
// (src/domain/api.ts). Applying remote rows never writes to the outbox.

import type { Table } from 'dexie';
import type { SyncChange, SyncTable } from '../domain/api';
import { newReviewState } from '../domain/srs';
import type { Learner, ReviewDirection, ReviewState, Story, Word } from '../domain/types';
import { db, SYNC_CLOCK_KEY, subscribeOutbox, type OutboxRow } from './db';

const TABLE_ORDER: readonly SyncTable[] = ['learners', 'words', 'reviews', 'stories'];
const DIRECTIONS: readonly ReviewDirection[] = ['he-en', 'en-he'];

function validMs(iso: unknown): number | undefined {
  if (typeof iso !== 'string') return undefined;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? undefined : ms;
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function dataTable(table: SyncTable): Table<{ id: string }, string> {
  return db[table] as unknown as Table<{ id: string }, string>;
}

/** Keeps the newest of the stored clock and `changedAt` (inside an rw transaction with `settings`). */
async function raiseClock(changedAt: string | undefined): Promise<void> {
  const ms = validMs(changedAt);
  if (changedAt === undefined || ms === undefined) return;
  const stored = await db.settings.get(SYNC_CLOCK_KEY);
  const storedMs = validMs(stored?.value);
  if (storedMs === undefined || ms > storedMs) await db.settings.put({ key: SYNC_CLOCK_KEY, value: changedAt });
}

// --- outbox ---

/**
 * The oldest pending changes: parents before children (learners, words, reviews,
 * stories), oldest first within a table, at most `limit`, each with its current row
 * (null when the row is gone).
 */
export async function readOutbox(limit: number): Promise<SyncChange[]> {
  return db.transaction('r', [db.learners, db.words, db.reviews, db.stories, db.outbox], async () => {
    const all = await db.outbox.toArray();
    all.sort(
      (a, b) =>
        TABLE_ORDER.indexOf(a.table) - TABLE_ORDER.indexOf(b.table) ||
        byString(a.changedAt, b.changedAt) ||
        byString(a.id, b.id),
    );
    const picked = all.slice(0, Math.max(0, limit));
    const changes: SyncChange[] = [];
    for (const table of TABLE_ORDER) {
      const mine = picked.filter((r) => r.table === table);
      const rows = await dataTable(table).bulkGet(mine.map((r) => r.id));
      mine.forEach((r, i) => changes.push({ table, id: r.id, changedAt: r.changedAt, row: rows[i] ?? null }));
    }
    return changes;
  });
}

/**
 * Removes the outbox rows that were pushed, but only where `changedAt` is still the
 * pushed one (an edit made during the push stays), and records the newest pushed time.
 */
export async function clearPushed(changes: SyncChange[]): Promise<void> {
  if (changes.length === 0) return;
  await db.transaction('rw', db.outbox, db.settings, async () => {
    let newest: string | undefined;
    for (const change of changes) {
      const key = `${change.table}:${change.id}`;
      const row = await db.outbox.get(key);
      if (row !== undefined && row.changedAt === change.changedAt) await db.outbox.delete(key);
      const ms = validMs(change.changedAt);
      if (ms !== undefined && (newest === undefined || ms > (validMs(newest) as number))) newest = change.changedAt;
    }
    await raiseClock(newest);
  });
}

export async function hasPending(): Promise<boolean> {
  return (await db.outbox.count()) > 0;
}

/** Calls `listener` after a local change commits. Returns the function that stops it. */
export function onOutboxChange(listener: () => void): () => void {
  return subscribeOutbox(listener);
}

// --- applying remote rows ---

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): boolean {
  return typeof value === 'string';
}

function num(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}

/** True when `row` has the shape of its table's row type and `id` equals `id`. */
function validRow(table: SyncTable, id: string, row: unknown): boolean {
  if (!isRecord(row) || row.id !== id) return false;
  switch (table) {
    case 'learners':
      return str(row.name) && str(row.createdAt);
    case 'words':
      return (
        str(row.learnerId) &&
        str(row.hebrew) &&
        str(row.searchKey) &&
        str(row.english) &&
        str(row.partOfSpeech) &&
        Array.isArray(row.tags) &&
        str(row.createdAt) &&
        str(row.updatedAt)
      );
    case 'reviews':
      return (
        str(row.learnerId) &&
        str(row.wordId) &&
        (row.direction === 'he-en' || row.direction === 'en-he') &&
        num(row.ease) &&
        num(row.intervalDays) &&
        num(row.repetitions) &&
        num(row.lapses) &&
        str(row.dueAt)
      );
    case 'stories':
      return (
        str(row.learnerId) &&
        str(row.title) &&
        Array.isArray(row.lines) &&
        Array.isArray(row.wordIds) &&
        (row.source === 'template' || row.source === 'pasted') &&
        str(row.createdAt)
      );
  }
}

function validChange(change: SyncChange): boolean {
  return (
    isRecord(change) &&
    TABLE_ORDER.includes(change.table) &&
    typeof change.id === 'string' &&
    change.id !== '' &&
    validMs(change.changedAt) !== undefined &&
    (change.row === null || validRow(change.table, change.id, change.row))
  );
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  // A key holding undefined is the same as a missing key (a JSON round trip drops it).
  const ka = Object.keys(ra).filter((k) => ra[k] !== undefined);
  const kb = Object.keys(rb).filter((k) => rb[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.hasOwn(rb, k) && sameValue(ra[k], rb[k]));
}

/**
 * Applies rows from the server in one transaction. A row is put (or deleted when `row`
 * is null) unless the outbox holds a newer change for it; an outbox row that is older or
 * equal is removed. Invalid changes are ignored. Returns how many rows changed.
 */
export async function applyRemote(changes: SyncChange[]): Promise<number> {
  return db.transaction('rw', [db.learners, db.words, db.reviews, db.stories, db.outbox, db.settings], async () => {
    let changed = 0;
    let newest: string | undefined;
    const seen = new Map<string, number>();
    for (const change of changes) {
      if (!validChange(change)) continue;
      const key = `${change.table}:${change.id}`;
      const ms = validMs(change.changedAt) as number;
      const earlier = seen.get(key);
      if (earlier !== undefined && earlier > ms) continue;
      const pending = await db.outbox.get(key);
      const pendingMs = validMs(pending?.changedAt);
      if (pending !== undefined && pendingMs !== undefined && pendingMs > ms) continue;
      if (pending !== undefined) await db.outbox.delete(key);
      seen.set(key, ms);
      if (newest === undefined || ms > (validMs(newest) as number)) newest = change.changedAt;

      const table = dataTable(change.table);
      const stored = await table.get(change.id);
      if (change.row === null) {
        if (stored !== undefined) {
          await table.delete(change.id);
          changed += 1;
        }
      } else if (!sameValue(stored, change.row)) {
        await table.put(change.row as { id: string });
        changed += 1;
      }
    }
    await raiseClock(newest);
    return changed;
  });
}

/**
 * Housekeeping after a complete pull, without outbox rows: deletes reviews whose word is
 * gone and words, reviews and stories whose learner is gone, and gives a word that lacks
 * a review state a new one (a real review that arrives later replaces it). Returns how many
 * blank reviews it created; they are not put in the outbox.
 */
export async function removeOrphans(): Promise<number> {
  return db.transaction('rw', [db.learners, db.words, db.reviews, db.stories, db.outbox, db.settings], async () => {
    const learnerIds = new Set((await db.learners.toCollection().primaryKeys()) as string[]);
    const words: Word[] = await db.words.toArray();
    const goneWords = words.filter((w) => !learnerIds.has(w.learnerId));
    await db.words.bulkDelete(goneWords.map((w) => w.id));
    const liveWords = new Map(words.filter((w) => learnerIds.has(w.learnerId)).map((w) => [w.id, w]));

    const reviews: ReviewState[] = await db.reviews.toArray();
    const keptReviews = new Set<string>();
    const goneReviews: string[] = [];
    for (const r of reviews) {
      if (learnerIds.has(r.learnerId) && liveWords.has(r.wordId)) keptReviews.add(r.id);
      else goneReviews.push(r.id);
    }
    await db.reviews.bulkDelete(goneReviews);

    const stories: Story[] = await db.stories.toArray();
    await db.stories.bulkDelete(stories.filter((s) => !learnerIds.has(s.learnerId)).map((s) => s.id));

    const now = new Date();
    const blanks: ReviewState[] = [];
    for (const word of liveWords.values()) {
      for (const direction of DIRECTIONS) {
        const state = newReviewState(word.learnerId, word.id, direction, now);
        if (!keptReviews.has(state.id)) blanks.push(state);
      }
    }
    await db.reviews.bulkPut(blanks);
    return blanks.length;
  });
}

/** Puts every existing row in the outbox with its own time; never replaces an outbox row that exists. */
export async function queueEverything(): Promise<void> {
  await db.transaction('rw', [db.learners, db.words, db.reviews, db.stories, db.outbox], async () => {
    const now = new Date().toISOString();
    const existing = new Set((await db.outbox.toCollection().primaryKeys()) as string[]);
    const rows: OutboxRow[] = [];
    const add = (table: SyncTable, id: string, time: unknown): void => {
      const key = `${table}:${id}`;
      if (existing.has(key)) return;
      const ms = validMs(time);
      rows.push({ key, table, id, changedAt: ms === undefined ? now : new Date(ms).toISOString() });
    };
    const learners: Learner[] = await db.learners.toArray();
    for (const l of learners) add('learners', l.id, l.createdAt);
    const words: Word[] = await db.words.toArray();
    const wordCreated = new Map(words.map((w) => [w.id, w.createdAt]));
    for (const w of words) add('words', w.id, w.updatedAt);
    const reviews: ReviewState[] = await db.reviews.toArray();
    for (const r of reviews) add('reviews', r.id, r.lastReviewedAt ?? wordCreated.get(r.wordId));
    const stories: Story[] = await db.stories.toArray();
    for (const s of stories) add('stories', s.id, s.createdAt);
    await db.outbox.bulkPut(rows);
  });
}

/** Empties the four tables and the outbox; keeps settings except `activeLearnerId`. */
export async function wipeLearningData(): Promise<void> {
  await db.transaction('rw', [db.learners, db.words, db.reviews, db.stories, db.outbox, db.settings], async () => {
    await Promise.all([db.learners.clear(), db.words.clear(), db.reviews.clear(), db.stories.clear(), db.outbox.clear()]);
    await db.settings.delete('activeLearnerId');
  });
}
