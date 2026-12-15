// The single Dexie database for Shoresh and its repository functions.
// Schema: docs/DATA_MODEL.md. Every words/reviews/stories query is scoped to one learner.

import Dexie, { type EntityTable } from 'dexie';
import type { SyncTable } from '../domain/api';
import { toSearchKey } from '../domain/hebrew';
import { parseRoot } from '../domain/roots';
import { newReviewState } from '../domain/srs';
import type { Learner, ReviewDirection, ReviewState, Story, Word, WordInput } from '../domain/types';

/** One key/value row of the `settings` table. */
export interface SettingRow {
  key: string;
  value: unknown;
}

/** One row of the `outbox` table: a local change not yet pushed. A deletion is a row whose data row is gone. */
export interface OutboxRow {
  /** `<table>:<id>` */
  key: string;
  table: SyncTable;
  id: string;
  /** ISO 8601 UTC time of the change. */
  changedAt: string;
}

/** The `settings` key holding the newest `changedAt` this device has pushed or applied. */
export const SYNC_CLOCK_KEY = 'syncClock';

export class ShoreshDB extends Dexie {
  learners!: EntityTable<Learner, 'id'>;
  words!: EntityTable<Word, 'id'>;
  reviews!: EntityTable<ReviewState, 'id'>;
  stories!: EntityTable<Story, 'id'>;
  settings!: EntityTable<SettingRow, 'key'>;
  outbox!: EntityTable<OutboxRow, 'key'>;

  constructor() {
    super('shoresh');
    this.version(1).stores({
      learners: 'id',
      words: 'id, learnerId, searchKey, root, [learnerId+root], updatedAt',
      reviews: 'id, learnerId, wordId, dueAt, [learnerId+dueAt]',
      stories: 'id, learnerId, createdAt',
      settings: 'key',
    });
    this.version(2).stores({
      outbox: 'key',
    });
  }
}

export const db = new ShoreshDB();

const MAX_DATE_MS = 8.64e15;
const outboxListeners = new Set<() => void>();
const notifying = new WeakSet<object>();

/** Calls `listener` after a local change commits. Returns the function that stops it. */
export function subscribeOutbox(listener: () => void): () => void {
  outboxListeners.add(listener);
  return () => {
    outboxListeners.delete(listener);
  };
}

function notifyOutbox(): void {
  for (const listener of [...outboxListeners]) listener();
}

function validMs(iso: string | undefined): number | undefined {
  if (iso === undefined) return undefined;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? undefined : ms;
}

/**
 * Puts outbox rows for `ids` of `table`, with `changedAt` = now, but always later than the
 * outbox row already there and than the newest time this device pushed or applied.
 * Must run inside an rw transaction that includes `db.outbox` and `db.settings`.
 */
export async function recordChanges(table: SyncTable, ids: readonly string[]): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const keys = unique.map((id) => `${table}:${id}`);
  const existing = await db.outbox.bulkGet(keys);
  const clock = await db.settings.get(SYNC_CLOCK_KEY);
  const clockMs = typeof clock?.value === 'string' ? validMs(clock.value) : undefined;
  const nowMs = Date.now();
  const rows = unique.map((id, i): OutboxRow => {
    let ms = nowMs;
    const own = validMs(existing[i]?.changedAt);
    // A stored time too far ahead to add 1 ms to as a valid date is ignored, so a save never throws.
    if (own !== undefined && own >= ms && own < MAX_DATE_MS) ms = own + 1;
    if (clockMs !== undefined && clockMs >= ms && clockMs < MAX_DATE_MS) ms = clockMs + 1;
    return { key: keys[i] as string, table, id, changedAt: new Date(ms).toISOString() };
  });
  await db.outbox.bulkPut(rows);
  // Listen on the outermost transaction: it commits once, and not at all on a rollback.
  let tx = Dexie.currentTransaction;
  while (tx?.parent) tx = tx.parent;
  if (tx && !notifying.has(tx)) {
    notifying.add(tx);
    tx.on('complete', notifyOutbox);
  }
}

const DIRECTIONS: readonly ReviewDirection[] = ['he-en', 'en-he'];

/**
 * A random v4 UUID. Uses `crypto.randomUUID` when available; insecure contexts
 * (a plain-http LAN dev server) lack it, so fall back to `crypto.getRandomValues`,
 * and to `Math.random` when no Web Crypto exists at all.
 */
export function newId(): string {
  const c = (globalThis as { crypto?: Partial<Crypto> }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();

  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40; // version 4
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortLearners(learners: Learner[]): Learner[] {
  return [...learners].sort((a, b) => byString(a.createdAt, b.createdAt) || byString(a.id, b.id));
}

function newestFirst(words: Word[]): Word[] {
  return [...words].sort((a, b) => byString(b.updatedAt, a.updatedAt));
}

/** Recomputes the derived fields: `searchKey` from `hebrew`, and `root` as bare letters (dropped when invalid). */
function withDerived(word: Word): Word {
  const out: Word = { ...word, searchKey: toSearchKey(word.hebrew) };
  const root = word.root === undefined ? null : parseRoot(word.root);
  if (root === null) delete out.root;
  else out.root = root;
  return out;
}

// --- learners ---

/** All learners, oldest first. */
export async function listLearners(): Promise<Learner[]> {
  return sortLearners(await db.learners.toArray());
}

/**
 * Returns the first learner by `createdAt`, creating one named `name` when none exist.
 * Runs in one rw transaction so concurrent calls (React StrictMode) create only one learner.
 */
export async function ensureDefaultLearner(name = 'Me'): Promise<Learner> {
  return db.transaction('rw', db.learners, db.outbox, db.settings, async () => {
    const first = sortLearners(await db.learners.toArray())[0];
    if (first) return first;
    const learner: Learner = { id: newId(), name, createdAt: new Date().toISOString() };
    await db.learners.add(learner);
    await recordChanges('learners', [learner.id]);
    return learner;
  });
}

export async function addLearner(name: string): Promise<Learner> {
  const learner: Learner = { id: newId(), name, createdAt: new Date().toISOString() };
  await db.transaction('rw', db.learners, db.outbox, db.settings, async () => {
    await db.learners.add(learner);
    await recordChanges('learners', [learner.id]);
  });
  return learner;
}

export async function renameLearner(id: string, name: string): Promise<void> {
  await db.transaction('rw', db.learners, db.outbox, db.settings, async () => {
    const changed = await db.learners.update(id, { name });
    if (changed > 0) await recordChanges('learners', [id]);
  });
}

// --- settings ---

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db.settings.get(key);
  return row === undefined ? fallback : (row.value as T);
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value });
}

// --- words ---

/** A learner's words, most recently updated first. */
export async function listWords(learnerId: string): Promise<Word[]> {
  return newestFirst(await db.words.where('learnerId').equals(learnerId).toArray());
}

/**
 * A learner's words matching `query`: `toSearchKey(query)` as a substring of
 * `searchKey` (ignores niqqud and final letters), or a case-insensitive substring of
 * `english` / `transliteration`. An empty query returns all. Newest `updatedAt` first.
 */
export async function searchWords(learnerId: string, query: string): Promise<Word[]> {
  const words = await listWords(learnerId);
  const text = query.trim().toLowerCase();
  if (text === '') return words;
  const key = toSearchKey(query);
  return words.filter(
    (w) =>
      (key !== '' && w.searchKey.includes(key)) ||
      w.english.toLowerCase().includes(text) ||
      (w.transliteration ?? '').toLowerCase().includes(text),
  );
}

export async function getWord(id: string): Promise<Word | undefined> {
  return db.words.get(id);
}

/**
 * Adds a word (Hebrew stored exactly as typed) and its two review states
 * ('he-en' and 'en-he'), both due now.
 */
export async function addWord(learnerId: string, input: WordInput): Promise<Word> {
  const now = new Date();
  const stamp = now.toISOString();
  const word = withDerived({
    ...input,
    id: newId(),
    learnerId,
    searchKey: '',
    createdAt: stamp,
    updatedAt: stamp,
  });
  await db.transaction('rw', db.words, db.reviews, db.outbox, db.settings, async () => {
    await db.words.add(word);
    const states = DIRECTIONS.map((d) => newReviewState(learnerId, word.id, d, now));
    await db.reviews.bulkAdd(states);
    await recordChanges('words', [word.id]);
    await recordChanges('reviews', states.map((s) => s.id));
  });
  return word;
}

/** Applies `patch`, recomputes `searchKey` and `root`, and bumps `updatedAt`. Returns undefined when the word is missing. */
export async function updateWord(id: string, patch: Partial<WordInput>): Promise<Word | undefined> {
  return db.transaction('rw', db.words, db.outbox, db.settings, async () => {
    const existing = await db.words.get(id);
    if (!existing) return undefined;
    const word = withDerived({
      ...existing,
      ...patch,
      id: existing.id,
      learnerId: existing.learnerId,
      searchKey: existing.searchKey,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    });
    await db.words.put(word);
    await recordChanges('words', [id]);
    return word;
  });
}

/** Deletes a word and all of its review states. */
export async function deleteWord(id: string): Promise<void> {
  await db.transaction('rw', db.words, db.reviews, db.outbox, db.settings, async () => {
    const reviewIds = (await db.reviews.where('wordId').equals(id).primaryKeys()) as string[];
    const existed = (await db.words.get(id)) !== undefined;
    await db.reviews.bulkDelete(reviewIds);
    await db.words.delete(id);
    await recordChanges('reviews', reviewIds);
    if (existed) await recordChanges('words', [id]);
  });
}

/** A learner's words with `root` (typed in any accepted form), newest first. */
export async function wordsByRoot(learnerId: string, root: string): Promise<Word[]> {
  const key = parseRoot(root) ?? root;
  return newestFirst(await db.words.where('[learnerId+root]').equals([learnerId, key]).toArray());
}

/** The learner's roots with their word counts, by count desc then root. */
export async function listRoots(learnerId: string): Promise<Array<{ root: string; count: number }>> {
  const counts = new Map<string, number>();
  for (const word of await db.words.where('learnerId').equals(learnerId).toArray()) {
    if (word.root) counts.set(word.root, (counts.get(word.root) ?? 0) + 1);
  }
  return Array.from(counts, ([root, count]) => ({ root, count })).sort(
    (a, b) => b.count - a.count || byString(a.root, b.root),
  );
}

// --- reviews ---

/** The learner's review states due at or before `now`, earliest due first, at most `limit`. */
export async function dueReviews(learnerId: string, now: Date, limit = 20): Promise<ReviewState[]> {
  return db.reviews
    .where('[learnerId+dueAt]')
    .between([learnerId, Dexie.minKey], [learnerId, now.toISOString()], true, true)
    .limit(limit)
    .toArray();
}

/** How many of the learner's review states are due at or before `now` (same boundary as `dueReviews`, no limit). */
export async function countDueReviews(learnerId: string, now: Date): Promise<number> {
  return db.reviews
    .where('[learnerId+dueAt]')
    .between([learnerId, Dexie.minKey], [learnerId, now.toISOString()], true, true)
    .count();
}

export async function saveReview(state: ReviewState): Promise<void> {
  await db.transaction('rw', db.reviews, db.outbox, db.settings, async () => {
    await db.reviews.put(state);
    await recordChanges('reviews', [state.id]);
  });
}

// --- stories ---

/** A learner's stories, newest first. */
export async function listStories(learnerId: string): Promise<Story[]> {
  const stories = await db.stories.where('learnerId').equals(learnerId).toArray();
  return stories.sort((a, b) => byString(b.createdAt, a.createdAt));
}

export async function saveStory(story: Story): Promise<void> {
  await db.transaction('rw', db.stories, db.outbox, db.settings, async () => {
    await db.stories.put(story);
    await recordChanges('stories', [story.id]);
  });
}

export async function deleteStory(id: string): Promise<void> {
  await db.transaction('rw', db.stories, db.outbox, db.settings, async () => {
    const existed = (await db.stories.get(id)) !== undefined;
    await db.stories.delete(id);
    if (existed) await recordChanges('stories', [id]);
  });
}
