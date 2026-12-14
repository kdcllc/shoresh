import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiClient } from '../data/apiClient';
import { addLearner, addWord, db, saveStory, updateWord } from '../data/db';
import { MAX_PUSH_BYTES, MAX_PUSH_CHANGES, type AccountInfo, type PullPage, type PushResult, type SyncChange, type SyncTable } from '../domain/api';
import type { Learner, ReviewState, Story, Word } from '../domain/types';
import { loadLink, loadPullPosition, saveLink, saveSignedIn, signOutLocally } from './account';
import { setBusy } from './busy';
import { createSyncEngine, type SyncEngine } from './syncEngine';

const A: AccountInfo = { accountId: 'acct-a', email: 'a@example.com', sessionEndsAt: '2027-01-01T00:00:00.000Z' };
const B: AccountInfo = { accountId: 'acct-b', email: 'b@example.com', sessionEndsAt: '2027-01-01T00:00:00.000Z' };
const MELEKH = 'מֶלֶךְ';
const OLD = '2026-12-01T00:00:00.000Z';
const NEW = '2026-12-10T00:00:00.000Z';

// --- a small in-memory server ---

class FakeServer {
  rows = new Map<string, { change: SyncChange; seq: number }>();
  seq = 0;
  pageSize = 1000;
  emptyFirstPage = false;
  rejectIds = new Set<string>();
  pushCalls: Array<{ accountId: string; changes: SyncChange[] }> = [];
  pullCalls: Array<{ accountId: string; since: number; next?: string }> = [];
  failPush: ((call: number) => Error | undefined) | undefined;
  failPull: ((call: number) => Error | undefined) | undefined;
  afterPush: ((call: number) => Promise<void>) | undefined;
  beforePush: ((call: number) => Promise<void>) | undefined;
  afterPull: ((call: number) => Promise<void>) | undefined;
  gate: Promise<void> | undefined;
  hangPull = false;
  inflight = 0;
  maxInflight = 0;

  private async busy<T>(work: () => Promise<T>): Promise<T> {
    this.inflight += 1;
    this.maxInflight = Math.max(this.maxInflight, this.inflight);
    try {
      return await work();
    } finally {
      this.inflight -= 1;
    }
  }

  seed(...changes: SyncChange[]): void {
    for (const change of changes) this.store(change);
  }

  private store(change: SyncChange): void {
    const key = `${change.table}:${change.id}`;
    const held = this.rows.get(key);
    if (held !== undefined && held.change.changedAt > change.changedAt) return;
    this.seq += 1;
    this.rows.set(key, { change, seq: this.seq });
  }

  pushed(): string[] {
    return this.pushCalls.flatMap((c) => c.changes.map((x) => `${x.table}:${x.id}`));
  }

  row(table: SyncTable, id: string): unknown {
    return this.rows.get(`${table}:${id}`)?.change.row;
  }

  api: ApiClient = {
    push: vi.fn((accountId: string, changes: SyncChange[]): Promise<PushResult> => this.busy(async () => {
      this.pushCalls.push({ accountId, changes });
      await this.beforePush?.(this.pushCalls.length);
      await this.gate;
      const failure = this.failPush?.(this.pushCalls.length);
      if (failure) throw failure;
      const rejected: PushResult['rejected'] = [];
      for (const change of changes) {
        if (this.rejectIds.has(change.id)) rejected.push({ table: change.table, id: change.id, reason: 'invalid' });
        else this.store(JSON.parse(JSON.stringify(change)) as SyncChange);
      }
      await this.afterPush?.(this.pushCalls.length);
      return { seq: this.seq, rejected };
    })),
    pull: vi.fn((accountId: string, since: number, next?: string): Promise<PullPage> => this.busy(async () => {
      this.pullCalls.push({ accountId, since, ...(next !== undefined ? { next } : {}) });
      if (this.hangPull) return new Promise<PullPage>(() => undefined);
      await this.gate;
      const failure = this.failPull?.(this.pullCalls.length);
      if (failure) throw failure;
      const call = this.pullCalls.length;
      const all = [...this.rows.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq).map((r) => r.change);
      if (this.emptyFirstPage && next === undefined) return { changes: [], seq: this.seq, next: '0' };
      const offset = next === undefined ? 0 : Number(next);
      const page = all.slice(offset, offset + this.pageSize);
      const more = offset + this.pageSize < all.length;
      await this.afterPull?.(call);
      return { changes: JSON.parse(JSON.stringify(page)) as SyncChange[], seq: this.seq, ...(more ? { next: String(offset + this.pageSize) } : {}) };
    })),
  } as unknown as ApiClient;
}

// --- row builders ---

function learnerRow(id: string, name: string, createdAt = OLD): Learner {
  return { id, name, createdAt };
}

function wordRow(id: string, learnerId: string, english: string, updatedAt = OLD): Word {
  return { id, learnerId, hebrew: MELEKH, searchKey: 'מלכ', english, partOfSpeech: 'noun', tags: [], createdAt: OLD, updatedAt };
}

function reviewRow(wordId: string, learnerId: string, direction: 'he-en' | 'en-he', repetitions: number): ReviewState {
  return { id: `${wordId}:${direction}`, learnerId, wordId, direction, ease: 2.5, intervalDays: repetitions * 10, repetitions, lapses: 0, dueAt: NEW };
}

function change(table: SyncTable, row: { id: string }, changedAt = OLD): SyncChange {
  return { table, id: row.id, changedAt, row };
}

function storyRow(id: string, learnerId: string, text: string): Story {
  return { id, learnerId, title: 'T', lines: [text] as unknown as Story['lines'], wordIds: [], source: 'pasted', createdAt: OLD };
}

async function names(): Promise<string[]> {
  return (await db.learners.toArray()).map((l) => l.name).sort();
}

async function signIn(info = A): Promise<void> {
  await saveSignedIn(info);
}

let activity: () => string = () => '';

function makeEngine(server: FakeServer, onApplied: () => void = () => undefined): SyncEngine {
  const engine = createSyncEngine({ api: server.api, onApplied });
  activity = () => `${engine.status().state}|${server.pullCalls.length}|${server.pushCalls.length}`;
  return engine;
}

const realSetTimeout = globalThis.setTimeout;
const pause = (ms: number): Promise<void> => new Promise((resolve) => realSetTimeout(resolve, ms));

/** Polls (in real time) until `condition` holds; throws after `limitMs`. */
async function waitFor(condition: () => boolean | Promise<boolean>, what: string, limitMs = 3000): Promise<void> {
  const end = performance.now() + limitMs;
  while (!(await condition())) {
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`);
    await pause(3);
  }
}

/** Waits until no run is going on and the engine and server have shown no new activity for a few polls. */
async function settle(): Promise<void> {
  let last = '';
  let same = 0;
  await waitFor(() => {
    const now = activity();
    same = now === last ? same + 1 : 0;
    last = now;
    return same >= 4 && !now.startsWith('syncing');
  }, 'the engine to go quiet');
}

/** Checks that `condition` keeps holding for `ms` of real time. */
async function stays(condition: () => boolean | Promise<boolean>, ms = 60): Promise<void> {
  const end = performance.now() + ms;
  do {
    expect(await condition()).toBe(true);
    await pause(3);
  } while (performance.now() < end);
}

/** Moves the fake clock while letting the real IndexedDB work in between. */
async function advance(ms: number): Promise<void> {
  await settle();
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

const drain = settle;

/** Makes the first transaction over tables that `match` reject, as a crash of the page would. */
function crashOnce(match: (tables: unknown[]) => boolean): void {
  const original = db.transaction.bind(db) as unknown as (...args: unknown[]) => Promise<unknown>;
  let armed = true;
  vi.spyOn(db, 'transaction').mockImplementation(((...args: unknown[]) => {
    const tables = args.slice(1, -1).flat();
    if (armed && match(tables)) {
      armed = false;
      return Promise.reject(new Error('crash'));
    }
    return original(...args);
  }) as never);
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setBusy('test', false);
  delete (globalThis.navigator as { locks?: unknown }).locks;
});

// --- first sync ---

describe('firstSync', () => {
  it('pushes everything on a device with only local words and links it afterwards', async () => {
    await signIn();
    const me = await addLearner('Me');
    const w1 = await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    const w2 = await addWord(me.id, { hebrew: 'סֵפֶר', english: 'book', partOfSpeech: 'noun', tags: [] });
    const server = new FakeServer();
    const engine = makeEngine(server);
    await engine.firstSync(A);

    expect(new Set(server.pushed())).toEqual(
      new Set([`learners:${me.id}`, `words:${w1.id}`, `words:${w2.id}`, `reviews:${w1.id}:he-en`, `reviews:${w1.id}:en-he`, `reviews:${w2.id}:he-en`, `reviews:${w2.id}:en-he`]),
    );
    expect(await db.outbox.count()).toBe(0);
    expect(await names()).toEqual(['Me']);
    expect(await loadLink()).toEqual({ accountId: A.accountId, email: A.email });
    expect(engine.status().state).toBe('idle');
    expect(engine.status().lastSyncedAt).toBeDefined();
    expect(server.pushCalls.every((c) => c.accountId === A.accountId)).toBe(true);
    expect(server.pullCalls.every((c) => c.accountId === A.accountId)).toBe(true);
  });

  it('renames a local learner whose name equals a different account learner, with the next free number', async () => {
    await signIn();
    const me = await addLearner('Me');
    await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    const server = new FakeServer();
    server.seed(change('learners', learnerRow('r1', 'Me')), change('learners', learnerRow('r2', 'Me (2)')), change('words', wordRow('rw', 'r1', 'book')));
    await makeEngine(server).firstSync(A);

    expect((await db.learners.get(me.id))?.name).toBe('Me (3)');
    expect((server.row('learners', me.id) as Learner).name).toBe('Me (3)');
    expect((await db.learners.get('r1'))?.name).toBe('Me');
    expect(await names()).toEqual(['Me', 'Me (2)', 'Me (3)']);
    expect(await db.words.get('rw')).toBeDefined();
  });

  it('drops an empty local learner, with its outbox row, when the account has a learner, and keeps all words', async () => {
    await signIn();
    const empty = await addLearner('Me');
    const server = new FakeServer();
    server.seed(change('learners', learnerRow('r1', 'Me')), change('words', wordRow('rw', 'r1', 'book')));
    await makeEngine(server).firstSync(A);

    expect(await db.learners.get(empty.id)).toBeUndefined();
    expect(server.pushed()).not.toContain(`learners:${empty.id}`);
    expect(await names()).toEqual(['Me']); // no "Me (2)": the empty one was dropped, not renamed
    expect(await db.outbox.count()).toBe(0);
  });

  it('keeps an empty local learner when the account has no learner', async () => {
    await signIn();
    const empty = await addLearner('Me');
    const server = new FakeServer();
    await makeEngine(server).firstSync(A);
    expect(await db.learners.get(empty.id)).toBeDefined();
    expect(server.pushed()).toContain(`learners:${empty.id}`);
  });

  it('keeps a local learner that holds words or stories when the account has a learner', async () => {
    await signIn();
    const full = await addLearner('Full');
    await addWord(full.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    const storyOnly = await addLearner('Stories');
    await db.stories.put(storyRow('s1', storyOnly.id, 'x'));
    const server = new FakeServer();
    server.seed(change('learners', learnerRow('remote-x', 'Remote')));
    await makeEngine(server).firstSync(A);
    expect(await db.learners.get(full.id)).toBeDefined();
    expect(await db.learners.get(storyOnly.id)).toBeDefined();
    expect(server.pushed()).toContain(`learners:${full.id}`);
  });

  it('keeps the newer row when the same id exists on both sides', async () => {
    await signIn();
    const L = learnerRow('L', 'Me');
    await db.learners.put(L);
    await db.words.bulkPut([wordRow('local-newer', 'L', 'local', NEW), wordRow('remote-newer', 'L', 'local', OLD)]);
    const server = new FakeServer();
    server.seed(change('words', wordRow('local-newer', 'L', 'remote', OLD), OLD), change('words', wordRow('remote-newer', 'L', 'remote', NEW), NEW));
    await makeEngine(server).firstSync(A);

    expect((await db.words.get('local-newer'))?.english).toBe('local');
    expect((await db.words.get('remote-newer'))?.english).toBe('remote');
    expect((server.row('words', 'local-newer') as Word).english).toBe('local');
    expect((server.row('words', 'remote-newer') as Word).english).toBe('remote');
    expect(server.pushed()).toContain('words:local-newer');
    expect(server.pushed()).not.toContain('words:remote-newer');
  });

  it('applies a remote deletion that is newer than the local row, and nothing else is dropped', async () => {
    await signIn();
    await db.learners.put(learnerRow('L', 'Me'));
    await db.words.put(wordRow('gone', 'L', 'x', OLD));
    await db.words.put(wordRow('kept', 'L', 'y', NEW));
    const server = new FakeServer();
    server.seed({ table: 'words', id: 'gone', changedAt: NEW, row: null });
    await makeEngine(server).firstSync(A);
    expect(await db.words.get('gone')).toBeUndefined();
    expect(await db.words.get('kept')).toBeDefined();
  });

  it('pulls every page, including an empty page that has a next', async () => {
    await signIn();
    const server = new FakeServer();
    server.pageSize = 2;
    server.emptyFirstPage = true;
    server.seed(change('learners', learnerRow('r1', 'R')), ...[1, 2, 3, 4].map((n) => change('words', wordRow(`rw${n}`, 'r1', `e${n}`))));
    await makeEngine(server).firstSync(A);
    expect(await db.words.count()).toBe(4);
    expect(server.pullCalls.length).toBeGreaterThanOrEqual(3);
    expect(await loadPullPosition()).toBe(server.seq - 0); // the position of the last page
  });

  it('rejects when the stored account is not the one passed', async () => {
    await signIn(B);
    const server = new FakeServer();
    await expect(makeEngine(server).firstSync(A)).rejects.toMatchObject({ status: 401, code: 'signed-out' });
    expect(server.api.push).not.toHaveBeenCalled();
    expect(server.api.pull).not.toHaveBeenCalled();
  });

  it('rejects, queues nothing and sends nothing when another account is linked on this device', async () => {
    await signIn(B);
    await saveLink({ accountId: A.accountId, email: A.email, since: 5 });
    const me = await addLearner('Me');
    await addWord(me.id, { hebrew: MELEKH, english: 'secret of A', partOfSpeech: 'noun', tags: [] });
    const outbox = await db.outbox.toArray();
    const server = new FakeServer();
    await expect(makeEngine(server).firstSync(B)).rejects.toBeInstanceOf(ApiError);
    expect(server.api.push).not.toHaveBeenCalled();
    expect(server.api.pull).not.toHaveBeenCalled();
    expect(await loadLink()).toEqual({ accountId: A.accountId, email: A.email });
    expect(await loadPullPosition()).toBe(5);
    expect(await db.outbox.toArray()).toEqual(outbox); // nothing was queued
  });

  describe('a learner dropped as empty', () => {
    async function setup(): Promise<{ server: FakeServer; empty: Learner; engine: SyncEngine }> {
      await signIn();
      const empty = await addLearner('Me');
      const dana = await addLearner('Dana');
      await addWord(dana.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
      const server = new FakeServer();
      server.seed(change('learners', learnerRow('r1', 'Remote')));
      return { server, empty, engine: makeEngine(server) };
    }

    it('is put back, with the word, when a word is saved for it during the push', async () => {
      const { server, empty, engine } = await setup();
      server.beforePush = async (call) => {
        if (call === 1) await addWord(empty.id, { hebrew: MELEKH, english: 'typed while syncing', partOfSpeech: 'noun', tags: [] });
      };
      await engine.firstSync(A);
      expect(await db.learners.get(empty.id)).toBeDefined();
      expect((server.row('learners', empty.id) as Learner | undefined)?.name).toBe('Me'); // the server already has it
      await engine.syncNow();
      await engine.syncNow();
      const word = (await db.words.where('learnerId').equals(empty.id).toArray())[0];
      expect(word?.english).toBe('typed while syncing');
      expect(await db.learners.get(empty.id)).toBeDefined();
      expect((server.row('learners', empty.id) as Learner).name).toBe('Me');
      expect((server.row('words', word?.id as string) as Word).english).toBe('typed while syncing');
    });

    it('is put back when a word is saved for it just after the first sync, before any orphan removal', async () => {
      const { server, empty, engine } = await setup();
      await engine.firstSync(A);
      expect(await db.learners.get(empty.id)).toBeUndefined();
      const word = await addWord(empty.id, { hebrew: MELEKH, english: 'late', partOfSpeech: 'noun', tags: [] });
      await engine.syncNow();
      await engine.syncNow();
      await engine.syncNow();
      expect(await db.words.get(word.id)).toBeDefined();
      expect(await db.learners.get(empty.id)).toBeDefined();
      expect((server.row('words', word.id) as Word).english).toBe('late');
      expect((server.row('learners', empty.id) as Learner).name).toBe('Me');
    });

    /** Words and stories on the server whose learner is not there: another device that pulls now would remove them. */
    function strays(server: FakeServer): string[] {
      return [...server.rows.values()]
        .map((r) => r.change)
        .filter((c) => c.table === 'words' || c.table === 'stories')
        .filter((c) => c.row !== null && server.row('learners', (c.row as Word | Story).learnerId) === undefined)
        .map((c) => `${c.table}:${c.id}`);
    }

    it.each(['word', 'story'])('reaches the server no later than a %s saved for it during the push', async (kind) => {
      const { server, empty, engine } = await setup();
      let saved = '';
      server.beforePush = async (call) => {
        if (call !== 1) return;
        if (kind === 'word') saved = `words:${(await addWord(empty.id, { hebrew: MELEKH, english: 'typed', partOfSpeech: 'noun', tags: [] })).id}`;
        else {
          await saveStory(storyRow('typed', empty.id, 'x'));
          saved = 'stories:typed';
        }
      };
      const seen: string[][] = [];
      server.afterPush = async () => {
        seen.push(strays(server)); // what another device would meet if it pulled after this batch
      };
      await engine.firstSync(A);
      expect(server.pushCalls[0]?.changes.some((c) => c.id === empty.id)).toBe(false); // it had been dropped
      expect(server.pushed()).toContain(saved);
      expect(seen).toEqual([[], []]);
    });

    it('reaches the server no later than a word saved for it just after the first sync, and onApplied is called', async () => {
      const { server, empty } = await setup();
      const applied = vi.fn();
      const engine = makeEngine(server, applied);
      await engine.firstSync(A);
      expect(await db.learners.get(empty.id)).toBeUndefined();
      expect(server.row('learners', empty.id)).toBeUndefined();
      await drain();
      applied.mockClear();
      const pushesBefore = server.pushCalls.length;

      // More than one batch, so the learner has to lead the first one.
      for (let n = 0; n < 40; n += 1) await addWord(empty.id, { hebrew: MELEKH, english: `late ${n}`, partOfSpeech: 'noun', tags: [] });
      const seen: string[][] = [];
      server.afterPush = async () => {
        seen.push(strays(server));
      };
      await engine.syncNow();
      await drain();
      expect(server.pushCalls.length - pushesBefore).toBe(2); // 1 learner, 40 words and 80 reviews
      expect(server.pushCalls[pushesBefore]?.changes[0]?.id).toBe(empty.id);
      expect(seen).toEqual([[], []]);
      expect(applied).toHaveBeenCalledTimes(1); // the learner is back; nothing else changed
    });

    it('reaches the server no later than a word saved for it between any two database steps', async () => {
      let afterDrop = 0;
      let steps = Infinity;
      for (let cut = 1; cut <= steps; cut += 1) {
        await db.delete();
        await db.open();
        const { server, empty, engine } = await setup();
        const seen: string[][] = [];
        server.afterPush = async () => {
          seen.push(strays(server));
        };
        // Saves the word right after the engine's transaction number `cut`, before the engine goes on.
        const original = db.transaction.bind(db) as unknown as (...args: unknown[]) => Promise<unknown>;
        let step = 0;
        let saving = false;
        let wordId = '';
        const spy = vi.spyOn(db, 'transaction').mockImplementation(((...args: unknown[]) => {
          if (saving || Dexie.currentTransaction) return original(...args);
          return (async () => {
            const result = await original(...args);
            step += 1;
            if (step === cut) {
              saving = true;
              if ((await db.learners.get(empty.id)) === undefined) afterDrop += 1;
              wordId = (await addWord(empty.id, { hebrew: MELEKH, english: 'typed', partOfSpeech: 'noun', tags: [] })).id;
              saving = false;
            }
            return result;
          })();
        }) as never);
        await engine.firstSync(A);
        await engine.syncNow();
        spy.mockRestore();
        steps = step; // how many there are to try
        await engine.syncNow();
        expect(seen.flat(), `after step ${cut}`).toEqual([]);
        expect(server.row('words', wordId), `after step ${cut}`).toBeDefined();
        expect(await db.learners.get(empty.id), `after step ${cut}`).toBeDefined();
      }
      expect(afterDrop).toBeGreaterThan(5);
    });

    it('gets the next free number after its name when another learner has that name', async () => {
      await signIn();
      const empty = await addLearner('Me');
      const server = new FakeServer();
      server.seed(change('learners', learnerRow('r1', 'Me')), change('learners', learnerRow('r2', 'Me (2)')));
      const engine = makeEngine(server);
      await engine.firstSync(A);
      expect(await names()).toEqual(['Me', 'Me (2)']); // dropped
      await addWord(empty.id, { hebrew: MELEKH, english: 'late', partOfSpeech: 'noun', tags: [] });
      await engine.syncNow();
      expect((await db.learners.get(empty.id))?.name).toBe('Me (3)');
      expect((server.row('learners', empty.id) as Learner).name).toBe('Me (3)');
      expect(await names()).toEqual(['Me', 'Me (2)', 'Me (3)']);
    });
  });

  it('calls onApplied once for a first sync that changed rows and then failed', async () => {
    await signIn();
    const me = await addLearner('Me');
    await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    const server = new FakeServer();
    server.seed(change('learners', learnerRow('r1', 'Remote')), change('words', wordRow('rw', 'r1', 'book')));
    server.failPush = () => new ApiError(0, 'offline');
    const applied = vi.fn();
    await expect(makeEngine(server, applied).firstSync(A)).rejects.toMatchObject({ code: 'offline' });
    await drain();
    expect(applied).toHaveBeenCalledTimes(1);
    expect(await db.words.get('rw')).toBeDefined();
  });

  it('rejects with an ApiError when the database, a lock or the call fails in some other way', async () => {
    await signIn();
    const server = new FakeServer();
    server.failPull = () => new TypeError('not an api error');
    await expect(makeEngine(server).firstSync(A)).rejects.toBeInstanceOf(ApiError);

    server.failPull = undefined;
    crashOnce((tables) => tables.includes(db.reviews)); // the transaction that applies a page
    server.seed(change('learners', learnerRow('r1', 'R')));
    const failure = await makeEngine(server).firstSync(A).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as Error & { cause?: Error }).cause?.message).toBe('crash');

    vi.restoreAllMocks();
    (globalThis.navigator as unknown as { locks: unknown }).locks = { request: () => Promise.reject(new DOMException('x', 'InvalidStateError')) };
    await expect(makeEngine(server).firstSync(A)).rejects.toBeInstanceOf(ApiError);
  });

  it('stops without applying the page, or saving a position or link, when the account changes during a pull', async () => {
    await signIn();
    const server = new FakeServer();
    server.pageSize = 1;
    server.seed(change('learners', learnerRow('r1', 'R')), change('words', wordRow('w1', 'r1', 'a')), change('words', wordRow('w2', 'r1', 'b')));
    server.afterPull = async (call) => {
      if (call === 1) {
        await signOutLocally();
        await saveSignedIn(B);
      }
    };
    const applied = vi.fn();
    await expect(makeEngine(server, applied).firstSync(A)).rejects.toMatchObject({ status: 401 });
    expect(server.pullCalls.length).toBe(1); // the first page had a next, and nothing more was asked
    expect(server.pushCalls.length).toBe(0);
    expect(await db.learners.count()).toBe(0); // that page was not applied
    expect(await loadLink()).toBeNull();
    expect(await loadPullPosition()).toBe(0);
    await drain();
    expect(applied).not.toHaveBeenCalled();
  });

  describe('interrupted', () => {
    async function seedClash(server: FakeServer): Promise<{ meId: string }> {
      const me = await addLearner('Me');
      await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
      await addLearner('Empty');
      server.seed(change('learners', learnerRow('r1', 'Me')), change('words', wordRow('rw', 'r1', 'book')));
      return { meId: me.id };
    }

    async function finalState(server: FakeServer): Promise<unknown> {
      return {
        names: await names(),
        words: (await db.words.toArray()).map((w) => w.id).sort(),
        server: [...server.rows.keys()].sort(),
        outbox: await db.outbox.count(),
        linked: (await loadLink())?.accountId,
      };
    }

    it('after the pull and the renaming: no link, and the next call finishes with the same result as an uninterrupted one', async () => {
      await signIn();
      const server = new FakeServer();
      const { meId } = await seedClash(server);
      server.failPush = () => new ApiError(0, 'offline');
      await expect(makeEngine(server).firstSync(A)).rejects.toMatchObject({ code: 'offline' });
      expect(await loadLink()).toBeNull();
      expect(await loadPullPosition()).toBe(0);
      expect((await db.learners.get(meId))?.name).toBe('Me (2)'); // the work done so far is kept

      server.failPush = undefined;
      await makeEngine(server).firstSync(A);
      const interrupted = await finalState(server);

      await db.delete();
      await db.open();
      await signIn();
      const clean = new FakeServer();
      await seedClash(clean);
      await makeEngine(clean).firstSync(A);
      const reference = (await finalState(clean)) as { names: string[]; server: string[]; words: string[] };
      const got = interrupted as { names: string[]; server: string[]; words: string[] };
      expect(got.names).toEqual(['Me', 'Me (2)']);
      expect(got.names).toEqual(reference.names);
      expect(got.server.length).toBe(reference.server.length);
      expect(got.words.length).toBe(reference.words.length);
      expect((interrupted as { linked: string }).linked).toBe(A.accountId);
    });

    it('after the pull and before the renaming: nothing is linked, and the next call renames and finishes', async () => {
      await signIn();
      const me = await addLearner('Me');
      await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
      const server = new FakeServer();
      server.seed(change('learners', learnerRow('r1', 'Me')), change('words', wordRow('rw', 'r1', 'book')));
      crashOnce((tables) => tables.length === 3 && tables.includes(db.learners) && !tables.includes(db.words)); // renameLearner
      await expect(makeEngine(server).firstSync(A)).rejects.toBeInstanceOf(ApiError);
      expect(await db.words.get('rw')).toBeDefined(); // the pull was applied
      expect((await db.learners.get(me.id))?.name).toBe('Me'); // not renamed yet
      expect(await loadLink()).toBeNull();
      expect(server.pushCalls.length).toBe(0);

      await makeEngine(server).firstSync(A);
      expect(await names()).toEqual(['Me', 'Me (2)']);
      expect((server.row('learners', me.id) as Learner).name).toBe('Me (2)');
      expect((await loadLink())?.accountId).toBe(A.accountId);
    });

    it('during the push: the learner the earlier try pushed is neither dropped nor renamed again, and the rest is pushed', async () => {
      await signIn();
      const me = await addLearner('Me');
      for (let n = 0; n < 60; n += 1) await addWord(me.id, { hebrew: MELEKH, english: `w${n}`, partOfSpeech: 'noun', tags: [] });
      const server = new FakeServer();
      server.seed(change('learners', learnerRow('r1', 'Me')));
      server.failPush = (call) => (call === 2 ? new ApiError(500, 'server-error') : undefined);
      await expect(makeEngine(server).firstSync(A)).rejects.toMatchObject({ status: 500 });
      expect(await loadLink()).toBeNull();
      expect(server.row('learners', me.id)).toBeDefined(); // the first batch reached the server

      server.failPush = undefined;
      await makeEngine(server).firstSync(A);
      expect(await names()).toEqual(['Me', 'Me (2)']);
      expect((server.row('learners', me.id) as Learner).name).toBe('Me (2)');
      expect([...server.rows.keys()].filter((k) => k.startsWith('words:')).length).toBe(60);
      expect([...server.rows.keys()].filter((k) => k.startsWith('reviews:')).length).toBe(120);
      expect(await db.outbox.count()).toBe(0);
      expect((await loadLink())?.accountId).toBe(A.accountId);
    });

    it('during the pull: nothing is saved, and the next call finishes', async () => {
      await signIn();
      const me = await addLearner('Me');
      await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
      const server = new FakeServer();
      server.pageSize = 1;
      server.seed(change('learners', learnerRow('r1', 'R')), change('words', wordRow('rw1', 'r1', 'a')), change('words', wordRow('rw2', 'r1', 'b')));
      server.failPull = (call) => (call === 2 ? new ApiError(0, 'offline') : undefined);
      await expect(makeEngine(server).firstSync(A)).rejects.toMatchObject({ code: 'offline' });
      expect(await loadLink()).toBeNull();
      expect(server.pushCalls.length).toBe(0);
      server.failPull = undefined;
      await makeEngine(server).firstSync(A);
      expect(await db.words.count()).toBe(3);
      expect((await loadLink())?.accountId).toBe(A.accountId);
    });

    it('a start on a new engine after an interrupted first sync runs the first sync again', async () => {
      await signIn();
      const me = await addLearner('Me');
      const word = await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
      const server = new FakeServer();
      server.failPush = () => new ApiError(0, 'offline');
      await expect(makeEngine(server).firstSync(A)).rejects.toMatchObject({ code: 'offline' });
      expect(await loadLink()).toBeNull();

      server.failPush = undefined;
      const engine = makeEngine(server); // the next start of the app
      engine.start();
      try {
        await waitFor(async () => (await loadLink()) !== null, 'the link');
        await settle();
      } finally {
        engine.stop();
      }
      expect((await loadLink())?.accountId).toBe(A.accountId);
      expect(server.pushed()).toContain(`words:${word.id}`);
      expect(engine.status().state).toBe('idle');
    });
  });
});

// --- normal runs ---

describe('a normal run', () => {
  async function linked(): Promise<void> {
    await signIn();
    await saveLink({ accountId: A.accountId, email: A.email, since: 0 });
  }

  it('pushes in batches within the change and byte limits, parents first', async () => {
    await linked();
    const me = await addLearner('Me');
    for (let n = 0; n < 120; n += 1) await addWord(me.id, { hebrew: MELEKH, english: `w${n}`, partOfSpeech: 'noun', tags: [] });
    const server = new FakeServer();
    await makeEngine(server).syncNow();
    expect(server.pushCalls.length).toBe(Math.ceil(361 / MAX_PUSH_CHANGES));
    expect(server.pushCalls.every((c) => c.changes.length <= MAX_PUSH_CHANGES)).toBe(true);
    expect(server.pushed().length).toBe(361);
    expect(server.pushCalls[0]?.changes[0]?.table).toBe('learners');
    expect(await db.outbox.count()).toBe(0);
  });

  it('counts bytes, not characters, per batch', async () => {
    await linked();
    const me = await addLearner('Me');
    const big = 'א'.repeat(600_000); // 1.2 MB as UTF-8, 600 000 characters
    for (const id of ['s1', 's2', 's3']) await db.stories.put(storyRow(id, me.id, big));
    await db.outbox.bulkPut(['s1', 's2', 's3'].map((id) => ({ key: `stories:${id}`, table: 'stories' as const, id, changedAt: OLD })));
    const server = new FakeServer();
    await makeEngine(server).syncNow();
    const storyCalls = server.pushCalls.map((c) => c.changes.filter((x) => x.table === 'stories').length);
    expect(Math.max(...storyCalls)).toBe(1);
    expect(storyCalls.reduce((a, b) => a + b, 0)).toBe(3);
    for (const call of server.pushCalls) expect(new TextEncoder().encode(JSON.stringify({ changes: call.changes })).length).toBeLessThanOrEqual(MAX_PUSH_BYTES);
  });

  it('treats a row too large for a push as rejected without sending it, and keeps it on the device', async () => {
    await linked();
    const me = await addLearner('Me');
    await db.stories.put(storyRow('huge', me.id, 'x'.repeat(MAX_PUSH_BYTES + 10)));
    await db.outbox.put({ key: 'stories:huge', table: 'stories', id: 'huge', changedAt: OLD });
    const server = new FakeServer();
    const engine = makeEngine(server);
    await engine.syncNow();
    expect(server.pushed()).not.toContain('stories:huge');
    expect(server.pushed()).toContain(`learners:${me.id}`);
    expect(await db.stories.get('huge')).toBeDefined();
    expect(await db.outbox.get('stories:huge')).toBeUndefined();
    expect(engine.status().rejected).toBe(1);
  });

  it('removes a row the server rejected from the outbox, keeps it on the device and counts it', async () => {
    await linked();
    const me = await addLearner('Me');
    const word = await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    const server = new FakeServer();
    server.rejectIds.add(word.id);
    const engine = makeEngine(server);
    await engine.syncNow();
    expect(engine.status().rejected).toBe(1);
    expect(await db.words.get(word.id)).toBeDefined();
    expect(await db.outbox.count()).toBe(0);
    expect(engine.status().state).toBe('idle');
  });

  it('pulls every page from the saved position, applies it, saves the position after the last page and removes orphans', async () => {
    await linked();
    await db.learners.put(learnerRow('L', 'Me'));
    await db.words.put(wordRow('orphan', 'gone-learner', 'x'));
    const server = new FakeServer();
    server.seed(change('learners', learnerRow('L', 'Me')));
    server.seq = 10;
    server.pageSize = 2;
    server.emptyFirstPage = true;
    server.seed(...[1, 2, 3].map((n) => change('words', wordRow(`rw${n}`, 'L', `e${n}`, NEW), NEW)));
    // The words have reviews on the server, so no blank review is made and no extra pull is needed.
    server.seed(...[1, 2, 3].flatMap((n) => (['he-en', 'en-he'] as const).map((d) => change('reviews', reviewRow(`rw${n}`, 'L', d, 0), NEW))));
    await saveLink({ accountId: A.accountId, email: A.email, since: 10 });
    const applied = vi.fn();
    await makeEngine(server, applied).syncNow();
    await drain();
    expect(server.pullCalls[0]?.since).toBe(10);
    expect(server.pullCalls.every((c) => c.since === 10)).toBe(true);
    expect(await db.words.count()).toBe(3); // the orphan is gone
    expect(await db.words.get('orphan')).toBeUndefined();
    expect(await loadPullPosition()).toBe(server.seq);
    expect(applied).toHaveBeenCalledTimes(1);
  });

  describe('reviews that a device removed too early', () => {
    const GRADED = '2026-12-05T00:00:00.000Z';
    const EDITED = '2026-12-06T00:00:00.000Z';

    function realChanges(wordId: string, repetitions: number): SyncChange[] {
      return (['he-en', 'en-he'] as const).map((d) => change('reviews', reviewRow(wordId, 'L', d, repetitions), GRADED));
    }

    /** The server holds the learner, a deleted word's real reviews; this device has learner L and no word. */
    async function deviceWithoutWord(server: FakeServer, reviews: SyncChange[]): Promise<SyncEngine> {
      await linked();
      await db.learners.put(learnerRow('L', 'Me'));
      server.seed(change('learners', learnerRow('L', 'Me')), { table: 'words', id: 'w', changedAt: OLD, row: null }, ...reviews);
      await saveLink({ accountId: A.accountId, email: A.email, since: 0 });
      return makeEngine(server);
    }

    const fullPulls = (server: FakeServer): number => server.pullCalls.filter((c) => c.since === 0 && c.next === undefined).length;

    it("brings back the review progress when a later edit brings the word back, and keeps one extra pull", async () => {
      const server = new FakeServer();
      const engine = await deviceWithoutWord(server, realChanges('w', 4));
      await engine.syncNow(); // the reviews arrive while the word is deleted: removed as orphans
      expect(await db.reviews.count()).toBe(0);
      const pullsBefore = fullPulls(server);

      server.seed(change('words', wordRow('w', 'L', 'edited', EDITED), EDITED)); // the other device edits the word
      const applied = vi.fn();
      const second = makeEngine(server, applied);
      await second.syncNow();
      await drain();
      expect((await db.reviews.toArray()).map((r) => [r.id, r.repetitions]).sort()).toEqual([['w:en-he', 4], ['w:he-en', 4]]);
      expect(await db.outbox.count()).toBe(0);
      expect(applied).toHaveBeenCalledTimes(1);
      expect(fullPulls(server)).toBe(pullsBefore + 1);

      await second.syncNow();
      expect(fullPulls(server)).toBe(pullsBefore + 1);
      expect((await db.reviews.get('w:he-en'))?.repetitions).toBe(4);
    });

    it('keeps the blank reviews when the deletion is later than the grade', async () => {
      const server = new FakeServer();
      const engine = await deviceWithoutWord(server, (['he-en', 'en-he'] as const).map((d) => ({ table: 'reviews' as const, id: `w:${d}`, changedAt: EDITED, row: null })));
      await engine.syncNow();
      server.seed(change('words', wordRow('w', 'L', 'edited', '2026-12-07T00:00:00.000Z'), '2026-12-07T00:00:00.000Z'));
      await engine.syncNow();
      await drain();
      expect((await db.reviews.toArray()).map((r) => [r.id, r.repetitions]).sort()).toEqual([['w:en-he', 0], ['w:he-en', 0]]);
      expect(await db.outbox.count()).toBe(0);
    });

    it('does the extra pull on a later run when a run is cut off before it finishes', async () => {
      const server = new FakeServer();
      const engine = await deviceWithoutWord(server, realChanges('w', 4));
      await engine.syncNow();
      server.seed(change('words', wordRow('w', 'L', 'edited', EDITED), EDITED));
      const before = server.pullCalls.length;
      server.failPull = (call) => (call === before + 2 ? new ApiError(500, 'server-error') : undefined); // the extra pull
      await engine.syncNow();
      await drain();
      expect(await db.settings.get('reviewsToFetch')).toBeDefined();
      expect((await db.reviews.get('w:he-en'))?.repetitions).toBe(0);

      await engine.syncNow();
      await drain();
      expect((await db.reviews.get('w:he-en'))?.repetitions).toBe(4);
      expect(await db.settings.get('reviewsToFetch')).toBeUndefined();
    });

    it.each([
      ['no review on the server', (): SyncChange[] => []],
      ['the reviews held as deletions', (): SyncChange[] => (['he-en', 'en-he'] as const).map((d) => ({ table: 'reviews' as const, id: `w:${d}`, changedAt: EDITED, row: null }))],
    ])('makes at most one complete pull over four runs when the server has %s', async (_what, reviews) => {
      const server = new FakeServer();
      const engine = await deviceWithoutWord(server, reviews());
      await engine.syncNow();
      server.seed(change('words', wordRow('w', 'L', 'edited', '2026-12-07T00:00:00.000Z'), '2026-12-07T00:00:00.000Z'));
      await saveLink({ accountId: A.accountId, email: A.email, since: Math.max(await loadPullPosition(), 1) }); // ordinary pulls never start at 0
      const before = fullPulls(server);
      for (let run = 0; run < 4; run += 1) await engine.syncNow();
      await drain();
      expect(fullPulls(server) - before).toBe(1);
      expect((await db.reviews.toArray()).map((r) => [r.id, r.repetitions]).sort()).toEqual([['w:en-he', 0], ['w:he-en', 0]]);
    });

    it('never overwrites a local word edit that the server rejected, and does not move the position', async () => {
      await linked();
      const server = new FakeServer();
      server.seed(change('learners', learnerRow('L', 'Me')), change('words', wordRow('x', 'L', 'old')));
      server.seed(...realChanges('x', 1));
      server.seed(change('words', wordRow('y', 'L', 'new', NEW), NEW)); // arrives without reviews: blanks are made
      await db.learners.put(learnerRow('L', 'Me'));
      await db.words.put(wordRow('x', 'L', 'old'));
      await db.reviews.bulkPut(realChanges('x', 1).map((c) => c.row as ReviewState));
      await saveLink({ accountId: A.accountId, email: A.email, since: server.seq - 1 });
      server.rejectIds.add('x');
      await updateWord('x', { english: 'edited here' });
      const engine = makeEngine(server);
      await engine.syncNow();
      await drain();
      expect(engine.status().rejected).toBe(1);
      expect(fullPulls(server)).toBe(1);
      expect((await db.words.get('x'))?.english).toBe('edited here');
      expect(await db.words.get('y')).toBeDefined();
      expect(await loadPullPosition()).toBe(server.seq);
    });
  });

  it('does not save the position when a page fails', async () => {
    await linked();
    await saveLink({ accountId: A.accountId, email: A.email, since: 4 });
    const server = new FakeServer();
    server.failPull = () => new ApiError(500, 'server-error');
    await makeEngine(server).syncNow();
    expect(await loadPullPosition()).toBe(4);
  });

  it('calls onApplied only for a run that changed local rows, and only when idle', async () => {
    await linked();
    const server = new FakeServer();
    const applied = vi.fn();
    const engine = makeEngine(server, applied);
    await engine.syncNow();
    await drain();
    expect(applied).not.toHaveBeenCalled();

    server.seed(change('learners', learnerRow('L', 'Me')));
    setBusy('test', true);
    await engine.syncNow();
    await drain();
    expect(applied).not.toHaveBeenCalled();
    setBusy('test', false);
    await drain();
    expect(applied).toHaveBeenCalledTimes(1);

    await engine.syncNow(); // nothing new
    await drain();
    expect(applied).toHaveBeenCalledTimes(1);
  });

  it('never starts while the stored account is another one than the linked one', async () => {
    await signIn(B);
    await saveLink({ accountId: A.accountId, email: A.email });
    const me = await addLearner('Me');
    await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    const server = new FakeServer();
    const engine = makeEngine(server);
    await engine.syncNow();
    expect(server.api.push).not.toHaveBeenCalled();
    expect(server.api.pull).not.toHaveBeenCalled();
    expect(engine.status().state).toBe('failed');
  });

  it('does nothing and says signed-out when nobody is signed in', async () => {
    const server = new FakeServer();
    const engine = makeEngine(server);
    await engine.syncNow();
    expect(server.api.pull).not.toHaveBeenCalled();
    expect(engine.status().state).toBe('signed-out');
  });

  it('stops sending when the stored account changes during the run, and every call carries the account stored at its start', async () => {
    await linked();
    const me = await addLearner('Me');
    for (let n = 0; n < 60; n += 1) await addWord(me.id, { hebrew: MELEKH, english: `w${n}`, partOfSpeech: 'noun', tags: [] });
    const server = new FakeServer();
    server.afterPush = async (call) => {
      if (call === 1) {
        await signOutLocally();
        await saveSignedIn(B);
      }
    };
    const engine = makeEngine(server);
    await engine.syncNow();
    expect(server.pushCalls.length).toBe(1);
    expect(server.pushCalls[0]?.accountId).toBe(A.accountId);
    expect(server.api.pull).not.toHaveBeenCalled();
    expect(await loadPullPosition()).toBe(0);
  });

  it('runs one at a time and gives the second caller the same run, then runs once more for the change that came in', async () => {
    await linked();
    const server = new FakeServer();
    let release: () => void = () => undefined;
    server.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const engine = makeEngine(server);
    const first = engine.syncNow();
    const second = engine.syncNow();
    await waitFor(() => server.pullCalls.length === 1, 'the first pull');
    await stays(() => server.pullCalls.length === 1 && server.maxInflight === 1); // held at the gate; the second call did not start another
    server.gate = undefined;
    release();
    await Promise.all([first, second]);
    expect(server.pullCalls.length).toBe(2); // the one extra pass for the second request
  });

  it('takes a Web Lock for a run when the browser has them', async () => {
    await linked();
    const request = vi.fn(async (_name: string, callback: () => Promise<unknown>) => callback());
    (globalThis.navigator as unknown as { locks: unknown }).locks = { request };
    const server = new FakeServer();
    await makeEngine(server).syncNow();
    expect(request).toHaveBeenCalledWith('shoresh-sync', expect.any(Function));
    expect(server.api.pull).toHaveBeenCalled();
  });

  it('keeps a word that has a pending edit while its learner has not arrived, and removes orphans only when the outbox is empty', async () => {
    await linked();
    const server = new FakeServer();
    server.pageSize = 1;
    // The word arrives on page 2; its learner D is not in this pull (it was pushed a moment later).
    server.seed(change('learners', learnerRow('x', 'X')), change('words', wordRow('w', 'D', 'orig', NEW), NEW), change('learners', learnerRow('y', 'Y')));
    server.afterPull = async (call) => {
      if (call === 3) await updateWord('w', { english: 'edited' }); // an edit during the pull, after the word was applied
    };
    const engine = makeEngine(server);
    await engine.syncNow();
    expect((await db.words.get('w'))?.english).toBe('edited');
    expect(await db.outbox.get('words:w')).toBeDefined(); // the edit waits for the next run
    expect(server.pushed()).toEqual([]);
    expect((server.row('words', 'w') as Word).english).toBe('orig');

    server.afterPull = undefined;
    server.seed(change('learners', learnerRow('D', 'Dana'), NEW)); // the learner arrives in a later pull
    await engine.syncNow();
    await engine.syncNow();
    expect((await db.words.get('w'))?.english).toBe('edited');
    expect(await db.learners.get('D')).toBeDefined();
    expect((server.row('words', 'w') as Word).english).toBe('edited');
  });

  it('removes real orphans once the outbox is empty', async () => {
    await linked();
    await db.words.put(wordRow('orphan', 'nobody', 'x'));
    const server = new FakeServer();
    await makeEngine(server).syncNow();
    expect(await db.words.get('orphan')).toBeUndefined();
  });

  it.each([
    // As many reviews removed (their word is gone) as added (the word has none).
    ['the number of rows stays the same', ['gone:he-en', 'gone:en-he'], 'gone', 'L'],
    // Reviews of the word that name a learner who is gone are replaced by new ones with the same ids.
    ['the ids stay the same', ['w:he-en', 'w:en-he'], 'w', 'nobody'],
  ])('calls onApplied when the clean-up changed rows and %s', async (_what, ids, wordId, learnerId) => {
    await linked();
    await db.learners.put(learnerRow('L', 'Me'));
    await db.words.put(wordRow('w', 'L', 'king'));
    const review = (id: string): ReviewState => ({
      id, learnerId, wordId, direction: id.endsWith(':he-en') ? 'he-en' : 'en-he', ease: 2.5, intervalDays: 0, repetitions: 0, lapses: 0, dueAt: OLD,
    });
    await db.reviews.bulkPut(ids.map(review));
    const applied = vi.fn();
    const engine = makeEngine(new FakeServer(), applied);
    await engine.syncNow();
    await drain();
    expect((await db.reviews.toArray()).map((r) => [r.id, r.learnerId]).sort()).toEqual([['w:en-he', 'L'], ['w:he-en', 'L']]);
    expect(applied).toHaveBeenCalledTimes(1);

    await engine.syncNow(); // nothing left to clean up
    await drain();
    expect(applied).toHaveBeenCalledTimes(1);
  });

  it('calls onApplied once when a run changed rows and then failed on a later page', async () => {
    await linked();
    const server = new FakeServer();
    server.pageSize = 1;
    server.seed(change('learners', learnerRow('r1', 'R')), change('words', wordRow('w1', 'r1', 'a')), change('words', wordRow('w2', 'r1', 'b')));
    server.failPull = (call) => (call === 2 ? new ApiError(0, 'offline') : undefined);
    const applied = vi.fn();
    const engine = makeEngine(server, applied);
    await engine.syncNow();
    await drain();
    expect(await db.learners.get('r1')).toBeDefined();
    expect(applied).toHaveBeenCalledTimes(1);
    expect(engine.status().state).toBe('offline');
  });

  it('calls onApplied once when a run changed rows and then stopped because the account changed', async () => {
    await linked();
    const server = new FakeServer();
    server.pageSize = 1;
    server.seed(change('learners', learnerRow('r1', 'R')), change('words', wordRow('w1', 'r1', 'a')), change('words', wordRow('w2', 'r1', 'b')));
    server.afterPull = async (call) => {
      if (call === 2) {
        await signOutLocally();
        await saveSignedIn(B);
      }
    };
    const applied = vi.fn();
    await makeEngine(server, applied).syncNow();
    await drain();
    expect(server.pullCalls.length).toBe(2);
    expect(await db.learners.get('r1')).toBeDefined(); // page 1 was applied
    expect(await db.words.get('w1')).toBeUndefined(); // page 2 was not
    expect(applied).toHaveBeenCalledTimes(1);
    expect(await loadPullPosition()).toBe(0);
  });

  it('stops without applying the page or saving the position when the account changes during a pull', async () => {
    await linked();
    await saveLink({ accountId: A.accountId, email: A.email, since: 3 });
    const server = new FakeServer();
    server.pageSize = 1;
    server.seed(change('learners', learnerRow('r1', 'R')), change('words', wordRow('w1', 'r1', 'a')), change('words', wordRow('w2', 'r1', 'b')));
    server.seq = 10;
    server.seed(change('words', wordRow('w3', 'r1', 'c')), change('words', wordRow('w4', 'r1', 'd')));
    server.afterPull = async (call) => {
      if (call === 1) {
        await signOutLocally();
        await saveSignedIn(B);
      }
    };
    const applied = vi.fn();
    await makeEngine(server, applied).syncNow();
    await drain();
    expect(server.pullCalls.length).toBe(1);
    expect(await db.words.count()).toBe(0);
    expect(await loadPullPosition()).toBe(3);
    expect(applied).not.toHaveBeenCalled();
  });

  it('turns a database error into the failed state instead of rejecting syncNow', async () => {
    await linked();
    const server = new FakeServer();
    const engine = makeEngine(server);
    vi.spyOn(db.settings, 'get').mockRejectedValueOnce(new Error('disk'));
    await expect(engine.syncNow()).resolves.toBeUndefined();
    expect(engine.status().state).toBe('failed');
    await engine.syncNow();
    expect(engine.status().state).toBe('idle');
  });

  it('lets a first sync wait for the run that is going on instead of overlapping it', async () => {
    await linked();
    const me = await addLearner('Me');
    await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    const server = new FakeServer();
    let release: () => void = () => undefined;
    server.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const engine = makeEngine(server);
    const run = engine.syncNow();
    await waitFor(() => server.inflight === 1, 'the run to be in a call');
    const first = engine.firstSync(A);
    await stays(() => server.inflight === 1 && server.maxInflight === 1);
    server.gate = undefined;
    release();
    await Promise.all([run, first]);
    expect(server.maxInflight).toBe(1);
    expect(engine.status().state).toBe('idle');
    expect(server.pullCalls.length).toBeGreaterThanOrEqual(2); // the run's pull and the first sync's own
  });
});

// --- triggers, waits and failures ---

describe('triggers', () => {
  let visibility = 'visible';
  let engine: SyncEngine | undefined;

  beforeEach(async () => {
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    await signIn();
    await saveLink({ accountId: A.accountId, email: A.email });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  });

  afterEach(() => {
    engine?.stop();
    engine = undefined;
    delete (document as unknown as { visibilityState?: unknown }).visibilityState;
  });

  function begin(server: FakeServer): SyncEngine {
    engine = makeEngine(server);
    engine.start();
    return engine;
  }

  it('runs at once on start', async () => {
    const server = new FakeServer();
    begin(server);
    await advance(0);
    await advance(50);
    expect(server.pullCalls.length).toBe(1);
  });

  it('runs 3 seconds after the last local change, and not before', async () => {
    const server = new FakeServer();
    begin(server);
    await advance(50);
    server.pullCalls.length = 0;
    const me = await addLearner('Me');
    await advance(2000);
    await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    await advance(2900);
    expect(server.pushCalls.length).toBe(0);
    expect(engine?.status().pending).toBe(true);
    await advance(200);
    expect(server.pushCalls.length).toBe(1);
    expect(server.pushCalls[0]?.changes.map((c) => c.table)).toContain('words');
    expect(engine?.status().pending).toBe(false);
  });

  it('runs when the device comes online and when the app becomes visible, but not when it becomes hidden', async () => {
    const server = new FakeServer();
    begin(server);
    await advance(50);
    const base = server.pullCalls.length;
    window.dispatchEvent(new Event('online'));
    await advance(50);
    expect(server.pullCalls.length).toBe(base + 1);
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(50);
    expect(server.pullCalls.length).toBe(base + 1);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(50);
    expect(server.pullCalls.length).toBe(base + 2);
  });

  it('runs every 5 minutes while visible, and not while hidden', async () => {
    const server = new FakeServer();
    begin(server);
    await advance(50);
    const base = server.pullCalls.length;
    await advance(5 * 60 * 1000);
    expect(server.pullCalls.length).toBe(base + 1);
    visibility = 'hidden';
    await advance(5 * 60 * 1000);
    expect(server.pullCalls.length).toBe(base + 1);
  });

  it('stops every trigger after stop()', async () => {
    const server = new FakeServer();
    const e = begin(server);
    await advance(50);
    e.stop();
    const base = server.pullCalls.length;
    window.dispatchEvent(new Event('online'));
    await addLearner('Me');
    await advance(10 * 60 * 1000);
    expect(server.pullCalls.length).toBe(base);
  });

  it('retries a failure with growing waits up to 5 minutes, then recovers', async () => {
    const server = new FakeServer();
    server.failPull = (call) => (call <= 8 ? new ApiError(500, 'server-error') : undefined);
    visibility = 'hidden'; // the 5-minute timer does not run while hidden, so only the retries show
    const e = begin(server);
    await advance(50);
    expect(e.status().state).toBe('failed');
    expect(server.pullCalls.length).toBe(1);
    const waits = [5000, 10000, 20000, 40000, 80000, 160000, 300000, 300000];
    for (const [n, wait] of waits.entries()) {
      await advance(wait - 1000);
      expect(server.pullCalls.length).toBe(n + 1); // not yet
      await advance(1000 + 50);
      expect(server.pullCalls.length).toBe(n + 2);
    }
    expect(e.status().state).toBe('idle');
    expect(e.status().lastSyncedAt).toBeDefined();
  });

  it('says offline when the network is down and retries when the device comes online', async () => {
    const server = new FakeServer();
    server.failPull = (call) => (call === 1 ? new ApiError(0, 'offline') : undefined);
    const e = begin(server);
    await advance(50);
    expect(e.status().state).toBe('offline');
    window.dispatchEvent(new Event('online'));
    await advance(50);
    expect(e.status().state).toBe('idle');
  });

  it('stops on a 401 with state signed-out until start() is called again', async () => {
    const server = new FakeServer();
    server.failPull = (call) => (call === 1 ? new ApiError(401, 'signed-out') : undefined);
    const e = begin(server);
    await advance(50);
    expect(e.status().state).toBe('signed-out');
    const base = server.pullCalls.length;
    window.dispatchEvent(new Event('online'));
    await addLearner('Me');
    await advance(20 * 60 * 1000);
    expect(server.pullCalls.length).toBe(base);
    await e.syncNow();
    expect(server.pullCalls.length).toBe(base);

    e.start();
    await advance(50);
    expect(server.pullCalls.length).toBe(base + 1);
    expect(e.status().state).toBe('idle');
  });

  it('waits for a Retry-After longer than the planned wait', async () => {
    const server = new FakeServer();
    server.failPull = (call) => (call === 1 ? new ApiError(429, 'too-many', 60) : undefined);
    visibility = 'hidden';
    begin(server);
    await advance(50);
    expect(server.pullCalls.length).toBe(1); // the planned wait would have been 5 s
    await advance(59_000 - 50);
    expect(server.pullCalls.length).toBe(1);
    await advance(1_500);
    expect(server.pullCalls.length).toBe(2);
  });

  it('counts a call with no answer within 60 seconds as failed, frees the lock and ignores the late answer', async () => {
    const server = new FakeServer();
    server.hangPull = true;
    visibility = 'hidden';
    const e = begin(server);
    await waitFor(() => server.pullCalls.length === 1, 'the first pull');
    await vi.advanceTimersByTimeAsync(59_000);
    await pause(20);
    expect(e.status().state).toBe('syncing');
    await vi.advanceTimersByTimeAsync(1_500);
    await waitFor(() => e.status().state === 'failed', 'the timeout');
    server.hangPull = false;
    await vi.advanceTimersByTimeAsync(5_100); // the retry takes the lock and finishes
    await waitFor(() => e.status().state === 'idle', 'the retry');
    expect(server.pullCalls.length).toBe(2);
  });

  it('turns a failing Web Lock into the failed state and retries', async () => {
    const request = vi.fn((_name: string, callback: () => Promise<unknown>) =>
      request.mock.calls.length === 1 ? Promise.reject(new DOMException('x', 'InvalidStateError')) : callback(),
    );
    (globalThis.navigator as unknown as { locks: unknown }).locks = { request };
    const server = new FakeServer();
    visibility = 'hidden';
    const e = begin(server);
    await waitFor(() => e.status().state === 'failed', 'the failure');
    await advance(5_100);
    expect(request).toHaveBeenCalledTimes(2);
    expect(e.status().state).toBe('idle');
  });

  it('sends nothing when stop() comes right after start(), before the run got to its first await', async () => {
    const server = new FakeServer();
    const e = makeEngine(server);
    e.start();
    e.stop();
    await settle();
    expect(server.pullCalls.length).toBe(0);
    expect(server.pushCalls.length).toBe(0);
    expect(e.status().state).toBe('idle');
  });

  it('ends in idle, never syncing, when stop() comes at any point of a run', async () => {
    const seen: Record<string, number> = {};
    for (let ticks = 0; ticks < 24; ticks += 1) {
      const server = new FakeServer();
      const e = makeEngine(server);
      e.start();
      for (let i = 0; i < ticks; i += 1) await (i % 2 === 0 ? Promise.resolve() : pause(0));
      e.stop();
      await settle();
      seen[e.status().state] = (seen[e.status().state] ?? 0) + 1;
    }
    expect(seen).toEqual({ idle: 24 });
  });

  it('tells subscribers when the status changes, until they unsubscribe', async () => {
    const server = new FakeServer();
    const e = makeEngine(server);
    engine = e;
    const listener = vi.fn();
    const off = e.subscribe(listener);
    await e.syncNow();
    expect(listener).toHaveBeenCalled();
    const count = listener.mock.calls.length;
    off();
    await e.syncNow();
    expect(listener.mock.calls.length).toBe(count);
  });
});
