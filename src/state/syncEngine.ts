// Keeps this device's rows in step with the signed-in account. Screen-free: no React.
// Rows move only through `syncStore.ts` / `db.ts`; the session token is never read here.

import { ApiError, type ApiClient } from '../data/apiClient';
import { db, recordChanges, renameLearner } from '../data/db';
import { applyRemote, clearPushed, hasPending, onOutboxChange, queueEverything, readOutbox, removeOrphans } from '../data/syncStore';
import { MAX_PUSH_BYTES, MAX_PUSH_CHANGES, type AccountInfo, type SyncChange } from '../domain/api';
import type { Learner } from '../domain/types';
import { checkLink, completeFirstSync, loadAccount, loadPullPosition, savePullPosition } from './account';
import { whenIdle } from './busy';

export type SyncState = 'idle' | 'syncing' | 'offline' | 'signed-out' | 'failed';
export interface SyncStatus { state: SyncState; lastSyncedAt?: string; pending: boolean; rejected: number }
export interface SyncEngine {
  firstSync(info: AccountInfo): Promise<void>; // rejects with ApiError when it cannot finish
  start(): void;
  stop(): void;
  syncNow(): Promise<void>;
  status(): SyncStatus;
  subscribe(listener: () => void): () => void;
}

const OUTBOX_DELAY_MS = 3000;
const INTERVAL_MS = 5 * 60 * 1000;
const FIRST_RETRY_MS = 5000;
const MAX_RETRY_MS = 5 * 60 * 1000;
const LOCK_NAME = 'shoresh-sync';
const ENVELOPE_BYTES = '{"changes":[]}'.length;
const CALL_TIMEOUT_MS = 60_000;
const DROPPED_KEY = 'droppedLearners';
const REVIEWS_KEY = 'reviewsToFetch'; // set with the blank reviews, cleared when the extra pull has finished
const DROPPED_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** The run ended because the account or the engine changed: nothing more is sent. */
class Stopped extends Error {}

/** What a run changed on this device, filled in as each step commits. */
interface Tally { changed: boolean }

/** A local learner the first sync dropped because it was empty; put back if a word or story still refers to it. */
interface DroppedLearner { learner: Learner; at: number }

const SYNC_TABLES = [db.learners, db.words, db.reviews, db.stories, db.outbox, db.settings];
const encoder = new TextEncoder();

/** An API call that gets no answer within 60 seconds counts as failed; a late answer is ignored. */
function withTimeout<T>(start: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ApiError(0, 'server-error')), CALL_TIMEOUT_MS);
    Promise.resolve()
      .then(start)
      .then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        },
      );
  });
}

/** Errors that are not from the API (database, locks) become an `ApiError` for callers of `firstSync`. */
function asApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const wrapped = new ApiError(0, 'server-error');
  Object.defineProperty(wrapped, 'cause', { value: error });
  return wrapped;
}

/** `name` with ` (2)`, or the next number that is not in `taken`. */
function nextFreeName(name: string, taken: ReadonlySet<string>): string {
  let n = 2;
  while (taken.has(`${name} (${n})`)) n += 1;
  return `${name} (${n})`;
}

function sizeOf(change: SyncChange): number {
  return encoder.encode(JSON.stringify(change)).length + 1;
}

interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

function webLocks(): LockManagerLike | undefined {
  const locks = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks;
  return locks !== undefined && typeof locks.request === 'function' ? locks : undefined;
}

export function createSyncEngine(options: { api: ApiClient; onApplied: () => void }): SyncEngine {
  const { api, onApplied } = options;

  let status: SyncStatus = { state: 'idle', pending: false, rejected: 0 };
  const listeners = new Set<() => void>();

  let started = false;
  let halted = false; // a 401 stopped the engine until start()
  let generation = 0; // changes on stop() and on a 401, ending runs that began earlier
  let failures = 0;
  let current: Promise<void> | null = null;
  let again = false;
  let chain: Promise<unknown> = Promise.resolve();

  let outboxTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let intervalTimer: ReturnType<typeof setInterval> | undefined;
  let teardown: Array<() => void> = [];

  function update(patch: Partial<SyncStatus>): void {
    status = { ...status, ...patch };
    for (const listener of [...listeners]) listener();
  }

  async function refreshPending(): Promise<void> {
    try {
      const pending = await hasPending();
      if (pending !== status.pending) update({ pending });
    } catch {
      // the flag stays as it was; the run's own error is reported elsewhere
    }
  }

  function applied(): void {
    whenIdle(onApplied);
  }

  /** One run at a time: in this tab through a queue, across tabs through Web Locks. */
  function exclusive<T>(job: () => Promise<T>): Promise<T> {
    const locks = webLocks();
    const task = chain.then(() => (locks === undefined ? job() : locks.request(LOCK_NAME, job)));
    chain = task.catch(() => undefined);
    return task;
  }

  /** Throws `Stopped` unless the run may still send: same stored account and, for engine runs, the same generation. */
  function makeGuard(accountId: string, gen: number | undefined): () => Promise<void> {
    return async () => {
      if (gen !== undefined && (generation !== gen || halted)) throw new Stopped();
      const stored = await loadAccount();
      if (stored?.accountId !== accountId) throw new Stopped();
    };
  }

  // --- the steps ---

  /**
   * The next changes to push. A dropped learner that is in use again is put back in the same
   * transaction, so it goes in the same batch as its first word or story, or an earlier one:
   * another device that gets the word without its learner would remove the word.
   */
  async function nextChanges(tally: Tally): Promise<SyncChange[]> {
    const { restored, changes } = await db.transaction('rw', SYNC_TABLES, async () => ({
      restored: await restoreDropped(),
      changes: await readOutbox(MAX_PUSH_CHANGES),
    }));
    if (restored) tally.changed = true;
    return changes;
  }

  /** Pushes the outbox in batches. Rows leave the outbox as they are sent or rejected. */
  async function pushAll(accountId: string, guard: () => Promise<void>, tally: Tally): Promise<void> {
    for (;;) {
      await guard();
      const candidates = await nextChanges(tally);
      if (candidates.length === 0) return;
      const batch: SyncChange[] = [];
      let bytes = ENVELOPE_BYTES;
      for (const change of candidates) {
        const size = sizeOf(change);
        if (bytes + size > MAX_PUSH_BYTES) break;
        batch.push(change);
        bytes += size;
      }
      if (batch.length === 0) {
        // The first row alone is too large for a push: it is rejected without being sent.
        await clearPushed(candidates.slice(0, 1));
        update({ rejected: status.rejected + 1 });
        continue;
      }
      const result = await withTimeout(() => api.push(accountId, batch));
      await clearPushed(batch);
      if (result.rejected.length > 0) update({ rejected: status.rejected + result.rejected.length });
    }
  }

  /** Pulls every page and applies it. Returns the last `seq` and the learner ids that arrived. */
  async function pullAll(
    accountId: string,
    since: number,
    guard: () => Promise<void>,
    tally: Tally,
    select?: (changes: SyncChange[]) => Promise<SyncChange[]>,
  ): Promise<{ seq: number; learnerIds: Set<string> }> {
    let next: string | undefined;
    const learnerIds = new Set<string>();
    for (;;) {
      await guard();
      const after = next;
      const page = await withTimeout(() => api.pull(accountId, since, after));
      await guard();
      const wanted = select === undefined ? page.changes : await select(page.changes);
      if ((await applyRemote(wanted)) > 0) tally.changed = true;
      for (const change of wanted) {
        if (change.table === 'learners' && change.row !== null) learnerIds.add(change.id);
      }
      if (page.next === undefined) return { seq: page.seq, learnerIds };
      next = page.next;
    }
  }

  async function readDropped(): Promise<DroppedLearner[]> {
    const row = await db.settings.get(DROPPED_KEY);
    return Array.isArray(row?.value) ? (row.value as DroppedLearner[]) : [];
  }

  /**
   * Puts back, with an outbox row, a dropped learner that a word or story now refers to
   * (saved for it by a screen that still showed it), with a number after its name when another
   * learner has that name. Forgets entries that are restored or old. Runs inside one transaction.
   */
  async function restoreDropped(): Promise<boolean> {
    return db.transaction('rw', [db.learners, db.words, db.stories, db.outbox, db.settings], async () => {
      const list = await readDropped();
      if (list.length === 0) return false;
      const keep: DroppedLearner[] = [];
      let restored = false;
      for (const entry of list) {
        const id = entry.learner.id;
        const referenced = (await db.words.where('learnerId').equals(id).count()) > 0 || (await db.stories.where('learnerId').equals(id).count()) > 0;
        if (referenced) {
          if ((await db.learners.get(id)) === undefined) {
            const taken = new Set((await db.learners.toArray()).map((l) => l.name));
            const { name } = entry.learner;
            await db.learners.put({ ...entry.learner, name: taken.has(name) ? nextFreeName(name, taken) : name });
            await recordChanges('learners', [id]);
            restored = true;
          }
        } else if (Date.now() - entry.at < DROPPED_KEEP_MS) {
          keep.push(entry);
        }
      }
      if (keep.length !== list.length) {
        if (keep.length === 0) await db.settings.delete(DROPPED_KEY);
        else await db.settings.put({ key: DROPPED_KEY, value: keep });
      }
      return restored;
    });
  }

  /**
   * What `removeOrphans` can change, as one string: which rows exist, and for reviews also
   * their parents, because it can replace a review with a new one that has the same id.
   */
  async function rowsPresent(): Promise<string> {
    const reviews = (await db.reviews.toArray()).map((r) => [r.id, r.learnerId, r.wordId]);
    return JSON.stringify([
      await db.learners.toCollection().primaryKeys(),
      await db.words.toCollection().primaryKeys(),
      await db.stories.toCollection().primaryKeys(),
      reviews,
    ]);
  }

  /**
   * Housekeeping after a complete pull: restores dropped learners that are in use, then
   * removes orphans only while the outbox is empty. Check and removal share one transaction,
   * so a row with a pending change is never deleted for lack of a parent; a later run retries.
   */
  async function cleanUp(tally: Tally): Promise<void> {
    const changed = await db.transaction('rw', SYNC_TABLES, async () => {
      const restored = await restoreDropped();
      if ((await db.outbox.count()) > 0) return restored;
      const before = await rowsPresent();
      const blanks = await removeOrphans();
      // Remembered with the blanks: a run cut off before the pull below still leaves the need.
      if (blanks > 0) await db.settings.put({ key: REVIEWS_KEY, value: true });
      return restored || before !== (await rowsPresent());
    });
    if (changed) tally.changed = true;
  }

  /** Keeps only reviews that are not deletions and whose word is on this device. */
  async function liveReviews(changes: SyncChange[]): Promise<SyncChange[]> {
    const reviews = changes.filter((c) => c.table === 'reviews' && typeof c.row === 'object' && c.row !== null);
    const wordIds = reviews.map((c) => String((c.row as { wordId?: unknown }).wordId));
    const words = await db.words.bulkGet(wordIds);
    return reviews.filter((_, i) => words[i] !== undefined);
  }

  /**
   * When blank reviews were created, one complete pull from 0 that applies only real reviews of
   * words on the device, so a review the server still holds replaces the blank. It ignores every
   * other row and never moves the saved position. Done once: the need is cleared when it finishes.
   */
  async function fetchBlankReviews(accountId: string, guard: () => Promise<void>, tally: Tally): Promise<void> {
    if ((await db.settings.get(REVIEWS_KEY)) === undefined) return;
    await pullAll(accountId, 0, guard, tally, liveReviews);
    await guard();
    await db.settings.delete(REVIEWS_KEY);
  }

  /** Drops empty local learners and renames name clashes; returns whether any row changed. */
  async function settleLearners(accountLearnerIds: Set<string>): Promise<boolean> {
    if (accountLearnerIds.size === 0) return false;
    let changed = false;

    const local = await db.learners.toArray();
    for (const learner of local) {
      if (accountLearnerIds.has(learner.id)) continue;
      const dropped = await db.transaction('rw', [db.learners, db.words, db.stories, db.outbox, db.settings], async () => {
        const words = await db.words.where('learnerId').equals(learner.id).count();
        const stories = await db.stories.where('learnerId').equals(learner.id).count();
        if (words > 0 || stories > 0) return false;
        await db.learners.delete(learner.id);
        await db.outbox.delete(`learners:${learner.id}`);
        const kept = await readDropped();
        await db.settings.put({ key: DROPPED_KEY, value: [...kept, { learner, at: Date.now() } satisfies DroppedLearner] });
        return true;
      });
      if (dropped) changed = true;
    }

    const learners = await db.learners.toArray();
    const accountNames = new Set(learners.filter((l) => accountLearnerIds.has(l.id)).map((l) => l.name));
    const taken = new Set(learners.map((l) => l.name));
    const mine = learners
      .filter((l) => !accountLearnerIds.has(l.id) && accountNames.has(l.name))
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
    for (const learner of mine) {
      const name = nextFreeName(learner.name, taken);
      taken.add(name);
      await renameLearner(learner.id, name);
      changed = true;
    }
    return changed;
  }

  async function runFirstSync(info: AccountInfo, guard: () => Promise<void>, tally: Tally): Promise<void> {
    await guard();
    await queueEverything();
    const pulled = await pullAll(info.accountId, 0, guard, tally);
    await guard();
    if (await settleLearners(pulled.learnerIds)) tally.changed = true;
    if (await restoreDropped()) tally.changed = true;
    await pushAll(info.accountId, guard, tally);
    // A word saved for a dropped learner since the last batch was read brings the learner back.
    if (await restoreDropped()) tally.changed = true;
    await guard();
    if (!(await completeFirstSync(info, pulled.seq))) throw new Stopped();
  }

  async function runNormal(accountId: string, guard: () => Promise<void>, tally: Tally): Promise<void> {
    await pushAll(accountId, guard, tally);
    const since = await loadPullPosition();
    const pulled = await pullAll(accountId, since, guard, tally);
    await guard();
    if (!(await savePullPosition(accountId, pulled.seq))) throw new Stopped();
    await cleanUp(tally);
    await fetchBlankReviews(accountId, guard, tally);
  }

  // --- running ---

  /** Records the outcome of a failed run. Returns true when a retry should be scheduled. */
  function fail(error: unknown): boolean {
    if (error instanceof ApiError && error.status === 401) {
      halted = true;
      generation += 1;
      update({ state: 'signed-out' });
      return false;
    }
    update({ state: error instanceof ApiError && error.code === 'offline' ? 'offline' : 'failed' });
    return true;
  }

  function scheduleRetry(error: unknown): void {
    if (!started) return;
    failures += 1;
    let wait = Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), MAX_RETRY_MS);
    if (error instanceof ApiError && error.retryAfterSeconds !== undefined) {
      wait = Math.min(Math.max(wait, error.retryAfterSeconds * 1000), MAX_RETRY_MS);
    }
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void syncNow();
    }, wait);
  }

  function succeeded(): void {
    failures = 0;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    update({ state: 'idle', lastSyncedAt: new Date().toISOString() });
  }

  /** One normal pass of the engine generation `gen`. Returns false when it failed and a retry is scheduled. */
  async function runOnce(gen: number): Promise<boolean> {
    const tally: Tally = { changed: false };
    try {
      if (halted || generation !== gen) {
        if (status.state === 'syncing') update({ state: 'idle' });
        return true;
      }
      const account = await loadAccount();
      if (account === null) {
        update({ state: 'signed-out' });
        return true;
      }
      const verdict = await checkLink(account);
      if (verdict === 'other-account') {
        update({ state: 'failed' }); // the person must choose; retrying would not help
        return true;
      }
      update({ state: 'syncing' });
      const guard = makeGuard(account.accountId, gen);
      if (verdict === 'linked') await runNormal(account.accountId, guard, tally);
      else await runFirstSync(account, guard, tally);
      succeeded();
      await refreshPending();
      return true;
    } catch (error) {
      if (error instanceof Stopped) {
        let account = null;
        try {
          account = await loadAccount();
        } catch {
          // treated as still signed in
        }
        update({ state: halted || account === null ? 'signed-out' : 'idle' });
        await refreshPending();
        return true;
      }
      const retry = fail(error);
      await refreshPending();
      if (retry) scheduleRetry(error);
      return !retry;
    } finally {
      if (tally.changed) applied();
    }
  }

  function syncNow(): Promise<void> {
    if (current !== null) {
      again = true;
      return current;
    }
    current = (async () => {
      try {
        let ok = true;
        do {
          again = false;
          const gen = generation; // before the first await: a stop() from here on ends this run
          try {
            ok = await exclusive(() => runOnce(gen));
          } catch (error) {
            // The lock or the database failed before or around the run: retry like any failure.
            ok = false;
            if (fail(error)) scheduleRetry(error);
          }
        } while (again && ok && !halted);
      } finally {
        current = null;
      }
    })();
    return current;
  }

  function clearTimers(): void {
    clearTimeout(outboxTimer);
    clearTimeout(retryTimer);
    clearInterval(intervalTimer);
    outboxTimer = undefined;
    retryTimer = undefined;
    intervalTimer = undefined;
  }

  function visible(): boolean {
    return typeof document === 'undefined' || document.visibilityState === 'visible';
  }

  return {
    firstSync(info) {
      return exclusive(async () => {
        const tally: Tally = { changed: false };
        let stored: AccountInfo | null;
        try {
          stored = await loadAccount();
          if (stored?.accountId !== info.accountId) throw new ApiError(401, 'signed-out');
          // Another account's words are never queued or sent: the person decides first.
          if ((await checkLink(stored)) === 'other-account') throw new ApiError(403, 'forbidden');
        } catch (error) {
          throw asApiError(error);
        }
        // The engine's own start/stop does not cancel a first sync the person asked for.
        const guard = makeGuard(info.accountId, undefined);
        update({ state: 'syncing' });
        try {
          await runFirstSync(stored, guard, tally);
          succeeded();
          await refreshPending();
        } catch (error) {
          const failure = error instanceof Stopped ? new ApiError(401, 'signed-out') : error;
          fail(failure);
          await refreshPending();
          throw failure;
        } finally {
          if (tally.changed) applied();
        }
      }).catch((error: unknown) => {
        throw asApiError(error); // a lock that fails
      });
    },

    start() {
      if (started) {
        halted = false;
        void syncNow();
        return;
      }
      started = true;
      halted = false;
      failures = 0;
      generation += 1;

      const trigger = (): void => {
        if (halted) return;
        failures = 0;
        void syncNow();
      };
      const onOnline = (): void => trigger();
      const onVisible = (): void => {
        if (visible()) trigger();
      };
      globalThis.addEventListener?.('online', onOnline);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
      const stopOutbox = onOutboxChange(() => {
        update({ pending: true });
        clearTimeout(outboxTimer);
        outboxTimer = setTimeout(() => {
          outboxTimer = undefined;
          if (!halted) void syncNow();
        }, OUTBOX_DELAY_MS);
      });
      intervalTimer = setInterval(() => {
        if (visible() && !halted) void syncNow();
      }, INTERVAL_MS);
      teardown = [
        () => globalThis.removeEventListener?.('online', onOnline),
        () => {
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
        },
        stopOutbox,
      ];

      void refreshPending();
      void syncNow();
    },

    stop() {
      started = false;
      generation += 1;
      clearTimers();
      for (const undo of teardown) undo();
      teardown = [];
    },

    syncNow,

    status() {
      return status;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
