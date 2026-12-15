/// <reference types="node" />
// The promises that cross task boundaries, tested with the real client code (the screens, the sync
// engine, the API client and the database) against the real API handlers over a memory store.
// Each simulated device has its own IndexedDB, its own cookies and its own module copies (the
// modules are loaded again for each device), so two devices never share a thing but the server.
// Nothing here uses the network or a fixed wait: the code waits for conditions.

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../src/data/apiClient';
import { isDeepStrictEqual } from 'node:util';
import { MAX_PUSH_CHANGES, type AccountInfo } from '../src/domain/api';
import type { ReviewState, Story, Word } from '../src/domain/types';
import type { SyncEngine } from '../src/state/syncEngine';
import { DAY_MS, FakeServer, type FakeDevice } from './helpers/fakeServer';

const EMAIL = 'learner@example.com';
const MELEKH = 'מֶלֶךְ'; // king
const SEFER = 'סֵפֶר'; // book
const BAYIT = 'בַּיִת'; // house
const WAIT = { timeout: 15_000, interval: 25 };

// A test signs in on screens, loads modules for each device and polls: more than the default 5 seconds.
vi.setConfig({ testTimeout: 60_000 });

// --- one device = one set of module copies on its own database ---

interface Mods {
  data: typeof import('../src/data/db');
  syncStore: typeof import('../src/data/syncStore');
  exportImport: typeof import('../src/data/exportImport');
  account: typeof import('../src/state/account');
  eng: typeof import('../src/state/syncEngine');
  client: typeof import('../src/data/apiClient');
  app: typeof import('../src/App');
}

interface Phone {
  device: FakeDevice;
  m: Mods;
  api: ApiClient;
  engine: SyncEngine;
  /** How many times the engine said that it changed rows on this device. */
  applied: { count: number };
  info?: AccountInfo;
}

const realFactory = Dexie.dependencies.indexedDB;
let server: FakeServer;

beforeEach(() => {
  server = new FakeServer();
  server.clock.install();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  server.clock.uninstall();
  Dexie.dependencies.indexedDB = realFactory;
  // A handler that threw was answered 500; no test here expects that.
  expect(server.errors).toEqual([]);
});

/** Loads the app's modules again on the device's own database. The earlier copies keep running. */
async function boot(device: FakeDevice): Promise<Phone> {
  vi.resetModules();
  Dexie.dependencies.indexedDB = device.idb as unknown as IDBFactory;
  const m: Mods = {
    data: await import('../src/data/db'),
    syncStore: await import('../src/data/syncStore'),
    exportImport: await import('../src/data/exportImport'),
    account: await import('../src/state/account'),
    eng: await import('../src/state/syncEngine'),
    client: await import('../src/data/apiClient'),
    app: await import('../src/App'),
  };
  await m.data.db.open();
  const api = m.client.createApiClient(device.fetch);
  const applied = { count: 0 };
  const engine = m.eng.createSyncEngine({ api, onApplied: () => void (applied.count += 1) });
  return { device, m, api, engine, applied };
}

/** Time passes for everyone (the true time), so every change has its own time. */
function later(ms = 1000): void {
  server.clock.tick(ms);
}

/** Runs `job` while the page reads this device's wall clock (a slow device reads an earlier time). */
function onPhone<T>(phone: Phone, job: () => Promise<T>): Promise<T> {
  return server.as(phone.device, job);
}

/** Signs in with the API (email, then the mailed code) and keeps the account on the device, without the screens. */
async function signInDirect(phone: Phone, email = EMAIL): Promise<AccountInfo> {
  await phone.api.requestCode(email);
  const info = await phone.api.verifyCode(email, server.codeFor(email));
  await phone.m.account.saveSignedIn(info);
  phone.info = info;
  return info;
}

async function firstSync(phone: Phone): Promise<void> {
  if (phone.info === undefined) throw new Error('sign in first');
  await onPhone(phone, () => phone.engine.firstSync(phone.info as AccountInfo));
}

async function syncNow(phone: Phone): Promise<void> {
  await onPhone(phone, () => phone.engine.syncNow());
}

/** A device that is signed in and has finished its first sync. */
async function signedInPhone(name: string, skewMs = 0): Promise<Phone> {
  const device = server.device(name);
  device.skewMs = skewMs;
  const phone = await boot(device);
  await signInDirect(phone);
  await firstSync(phone);
  return phone;
}

function wordInput(hebrew: string, english: string) {
  return { hebrew, english, partOfSpeech: 'noun' as const, tags: [] };
}

async function learnerOf(phone: Phone) {
  return phone.m.data.ensureDefaultLearner();
}

async function addWordOn(phone: Phone, hebrew: string, english: string): Promise<Word> {
  const learner = await learnerOf(phone);
  return onPhone(phone, () => phone.m.data.addWord(learner.id, wordInput(hebrew, english)));
}

async function gradeOn(phone: Phone, wordId: string, repetitions: number): Promise<ReviewState> {
  const review = await phone.m.data.db.reviews.get(`${wordId}:he-en`);
  if (!review) throw new Error('no review to grade');
  const graded: ReviewState = { ...review, repetitions, ease: 2.3, intervalDays: 6, lastReviewedAt: new Date().toISOString() };
  await onPhone(phone, () => phone.m.data.saveReview(graded));
  return graded;
}

/** Every row of the four synced tables on the device, by `table:id`. */
async function localRows(phone: Phone): Promise<Map<string, unknown>> {
  const { db } = phone.m.data;
  const out = new Map<string, unknown>();
  for (const table of ['learners', 'words', 'reviews', 'stories'] as const) {
    for (const row of await db[table].toArray()) out.set(`${table}:${row.id}`, JSON.parse(JSON.stringify(row)) as unknown);
  }
  return out;
}

async function wordsOf(phone: Phone): Promise<Map<string, Word>> {
  return new Map((await phone.m.data.db.words.toArray()).map((w) => [w.id, w]));
}

/** Waits until the account on the server holds `count` live words. */
async function serverHasWords(accountId: string, count: number): Promise<void> {
  await waitFor(async () => expect((await server.liveRows(accountId, 'words')).size).toBe(count), WAIT);
}

/** Every live row and every deletion on the server equals the device's rows. */
async function expectInStep(phone: Phone): Promise<void> {
  const accountId = (phone.info as AccountInfo).accountId;
  const local = await localRows(phone);
  const remote = await server.rows(accountId);
  const live = new Map([...remote].filter(([, change]) => change.row !== null).map(([key, change]) => [key, change.row]));
  expect(Object.fromEntries(local)).toEqual(Object.fromEntries(live));
  expect(await phone.m.data.db.outbox.count()).toBe(0);
}

// --- the screens ---

function nav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Main' });
}

/** The screen's Pealim lookup uses the app's default client, which calls the global `fetch`: this device's connection stands in for it. */
function openApp(phone: Phone, path = '/') {
  vi.stubGlobal('fetch', phone.device.fetch);
  const { App } = phone.m.app;
  return render(<App router="memory" account="required" api={phone.api} initialPath={path} />);
}

/** Email step, then the code step with the code the server mailed. */
async function signInThroughScreen(user: UserEvent, email = EMAIL): Promise<void> {
  await user.type(await screen.findByRole('textbox', { name: 'Email' }), email);
  await user.click(screen.getByRole('button', { name: 'Send me a code' }));
  const field = await screen.findByRole('textbox', { name: 'Code' });
  await user.type(field, server.codeFor(email));
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

async function appShown(): Promise<void> {
  await within(await screen.findByRole('banner')).findByText('Me', { selector: 'bdi' }, WAIT);
}

async function goTo(user: UserEvent, label: 'Words' | 'Settings') {
  await user.click(within(nav()).getByRole('link', { name: label }));
  await screen.findByRole('heading', { level: 1, name: label });
}

async function addWordThroughForm(user: UserEvent, hebrew: string, english: string) {
  await user.click(screen.getAllByRole('link', { name: /^Add (your first )?word$/ })[0] as HTMLElement);
  await screen.findByRole('heading', { level: 1, name: 'Add word' });
  await user.type(screen.getByRole('textbox', { name: 'Hebrew' }), hebrew);
  await user.type(screen.getByRole('textbox', { name: 'English' }), english);
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByRole('heading', { level: 1, name: 'Words' });
}

/** Settings, then "Sync now". The caller waits for what the run should have done. */
async function syncFromSettings(user: UserEvent) {
  await goTo(user, 'Settings');
  await user.click(screen.getByRole('button', { name: 'Sync now' }));
}

function wordListHebrew(): string[] {
  return Array.from(document.querySelectorAll('.word-list .word-hebrew'), (el) => el.textContent ?? '').sort();
}

// ---------------------------------------------------------------------------

describe('R2: a second device gets what the first one added', () => {
  it('signs in through the screen, adds a word, and a second empty device sees the word, its reviews and the learner', async () => {
    const phone = server.device('phone');
    const laptop = server.device('laptop');

    // The phone: first sign-in with no words opens the guide once, then a word is added by hand.
    const first = await boot(phone);
    const user = userEvent.setup();
    openApp(first);
    await signInThroughScreen(user);
    expect(await screen.findByRole('heading', { level: 1, name: 'Guide' }, WAIT)).toBeInTheDocument();
    await appShown();
    await goTo(user, 'Words');
    await addWordThroughForm(user, MELEKH, 'king');
    const word = (await first.m.data.db.words.toArray())[0] as Word;
    const graded = await gradeOn(first, word.id, 3);
    await syncFromSettings(user);
    const accountId = (await first.m.account.loadAccount())?.accountId as string;
    expect(accountId).toBeTruthy();
    await serverHasWords(accountId, 1);
    await waitFor(async () => expect((await server.liveRows<ReviewState>(accountId, 'reviews')).get(graded.id)?.repetitions).toBe(3), WAIT);
    const learners = [...(await server.liveRows(accountId, 'learners')).keys()];
    expect(learners).toHaveLength(1);
    cleanup();

    // The laptop: empty database, signs in through the screen.
    const second = await boot(laptop);
    expect(await second.m.data.db.words.count()).toBe(0);
    openApp(second);
    await signInThroughScreen(user);
    await appShown();
    expect(await screen.findByRole('heading', { level: 1, name: 'Words' }, WAIT)).toBeInTheDocument();
    await waitFor(() => expect(wordListHebrew()).toEqual([MELEKH]), WAIT);
    const there = (await second.m.data.db.words.toArray()) as Word[];
    expect(there).toHaveLength(1);
    expect(there[0]).toMatchObject({ id: word.id, hebrew: MELEKH, english: 'king' });
    // Its reviews arrived with the progress of the phone, and the learner is the phone's: no spare "Me".
    const reviews = await second.m.data.db.reviews.toArray();
    expect(reviews.map((r) => r.id).sort()).toEqual([`${word.id}:en-he`, `${word.id}:he-en`]);
    expect(reviews.find((r) => r.id === graded.id)).toMatchObject({ repetitions: 3, intervalDays: 6 });
    const there1 = await second.m.data.listLearners();
    expect(there1.map((l) => [l.id, l.name])).toEqual([[learners[0], 'Me']]);
    // The guide opened only on the first sign-in: with words on the device it stays shut.
    expect(screen.queryByRole('heading', { level: 1, name: 'Guide' })).not.toBeInTheDocument();
    expect(laptop.callsTo('GET', '/api/sync').length).toBeGreaterThan(0);
  });
});

describe('R3: edits, deletions and offline changes between two devices', () => {
  it('resolves two edits to the newest one, whichever device synced last', async () => {
    const a = await signedInPhone('a');
    const b = await signedInPhone('b');
    const word = await addWordOn(a, MELEKH, 'king');
    await syncNow(a);
    await syncNow(b);
    expect((await wordsOf(b)).get(word.id)?.english).toBe('king');

    // b edits first, a edits later; b syncs first, a syncs last. The later edit (a's) must win.
    later();
    await onPhone(b, () => b.m.data.updateWord(word.id, { english: 'ruler (b)' }));
    later();
    await onPhone(a, () => a.m.data.updateWord(word.id, { english: 'monarch (a)' }));
    await syncNow(b);
    await syncNow(a);
    await syncNow(b);
    expect((await wordsOf(a)).get(word.id)?.english).toBe('monarch (a)');
    expect((await wordsOf(b)).get(word.id)?.english).toBe('monarch (a)');
    expect((await server.liveRows<Word>(a.info?.accountId as string, 'words')).get(word.id)?.english).toBe('monarch (a)');

    // And the other way round: b's edit is the later one and a syncs first.
    later();
    await onPhone(a, () => a.m.data.updateWord(word.id, { english: 'king (a)' }));
    later();
    await onPhone(b, () => b.m.data.updateWord(word.id, { english: 'sovereign (b)' }));
    await syncNow(a);
    await syncNow(b);
    await syncNow(a);
    expect((await wordsOf(a)).get(word.id)?.english).toBe('sovereign (b)');
    expect((await wordsOf(b)).get(word.id)?.english).toBe('sovereign (b)');
    await expectInStep(a);
    await expectInStep(b);
  });

  it('removes a deleted word and its reviews on the other device', async () => {
    const a = await signedInPhone('a');
    const b = await signedInPhone('b');
    const word = await addWordOn(a, MELEKH, 'king');
    const keep = await addWordOn(a, SEFER, 'book');
    await syncNow(a);
    await syncNow(b);
    expect(await b.m.data.db.reviews.where('wordId').equals(word.id).count()).toBe(2);

    later();
    await onPhone(a, () => a.m.data.deleteWord(word.id));
    await syncNow(a);
    const accountId = a.info?.accountId as string;
    expect((await server.rows(accountId)).get(`words:${word.id}`)?.row).toBeNull();
    await syncNow(b);

    expect([...(await wordsOf(b)).keys()]).toEqual([keep.id]);
    expect(await b.m.data.db.reviews.where('wordId').equals(word.id).count()).toBe(0);
    expect(await b.m.data.db.reviews.where('wordId').equals(keep.id).count()).toBe(2);
    expect([...(await server.liveRows(accountId, 'words')).keys()]).toEqual([keep.id]);
    await expectInStep(b);
  });

  it('sends changes made offline after the connection is back', async () => {
    const a = await signedInPhone('a');
    const b = await signedInPhone('b');
    const old = await addWordOn(a, MELEKH, 'king');
    const doomed = await addWordOn(a, SEFER, 'book');
    await syncNow(a);
    await syncNow(b);

    b.device.online = false;
    later();
    await onPhone(b, () => b.m.data.updateWord(old.id, { english: 'king (edited offline)' }));
    const fresh = await addWordOn(b, BAYIT, 'house');
    await onPhone(b, () => b.m.data.deleteWord(doomed.id));
    await syncNow(b);
    expect(b.engine.status()).toMatchObject({ state: 'offline', pending: true });
    await syncNow(a);
    // Nothing arrived while b was offline.
    expect((await wordsOf(a)).get(old.id)?.english).toBe('king');
    expect((await wordsOf(a)).has(doomed.id)).toBe(true);
    expect((await wordsOf(a)).has(fresh.id)).toBe(false);

    b.device.online = true;
    later();
    await syncNow(b);
    expect(b.engine.status()).toMatchObject({ state: 'idle', pending: false });
    await syncNow(a);
    const words = await wordsOf(a);
    expect(words.get(old.id)?.english).toBe('king (edited offline)');
    expect(words.get(fresh.id)?.english).toBe('house');
    expect(words.has(doomed.id)).toBe(false);
    expect(await a.m.data.db.reviews.where('wordId').equals(doomed.id).count()).toBe(0);
    await expectInStep(a);
    await expectInStep(b);
  });

  it('keeps the word and the progress of the device that graded it when the other device deleted the word', async () => {
    const a = await signedInPhone('a');
    const b = await signedInPhone('b');
    const word = await addWordOn(a, MELEKH, 'king');
    await syncNow(a);
    await syncNow(b);

    later();
    await onPhone(a, () => a.m.data.deleteWord(word.id));
    await syncNow(a);
    // b did not hear of it: it grades the word, then edits it. Both come after a's deletion.
    later();
    const graded = await gradeOn(b, word.id, 4);
    later();
    await onPhone(b, () => b.m.data.updateWord(word.id, { english: 'king (kept)' }));
    await syncNow(b);
    await syncNow(a);
    await syncNow(b);
    await syncNow(a);

    for (const phone of [a, b]) {
      expect((await wordsOf(phone)).get(word.id)?.english).toBe('king (kept)');
      expect(await phone.m.data.db.reviews.get(graded.id)).toMatchObject({ repetitions: 4 });
      // The other direction was deleted with the word: a blank review stands in for it.
      expect(await phone.m.data.db.reviews.get(`${word.id}:en-he`)).toMatchObject({ repetitions: 0 });
    }
    const accountId = a.info?.accountId as string;
    expect((await server.liveRows(accountId, 'words')).has(word.id)).toBe(true);
    expect((await server.liveRows<ReviewState>(accountId, 'reviews')).get(graded.id)?.repetitions).toBe(4);
  });
});

describe('R4: a device with words from before accounts', () => {
  async function oldDevice(name: string): Promise<{ phone: Phone; words: Word[]; story: Story }> {
    const phone = await boot(server.device(name));
    const learner = await phone.m.data.ensureDefaultLearner('Me');
    const words: Word[] = [];
    words.push(await phone.m.data.addWord(learner.id, { ...wordInput(MELEKH, 'king'), root: 'מלך', gender: 'masculine', notes: 'a note', tags: ['royal'] }));
    words.push(await phone.m.data.addWord(learner.id, wordInput(SEFER, 'book')));
    words.push(await phone.m.data.addWord(learner.id, wordInput(BAYIT, 'house')));
    await phone.m.data.updateWord((words[1] as Word).id, { english: 'book (edited)' });
    await gradeOn(phone, (words[0] as Word).id, 2);
    const story: Story = {
      id: phone.m.data.newId(),
      learnerId: learner.id,
      title: 'A short story',
      lines: [{ hebrew: MELEKH, english: 'The king.', wordIds: [(words[0] as Word).id], marks: [MELEKH] }],
      wordIds: [(words[0] as Word).id],
      source: 'pasted',
      createdAt: new Date().toISOString(),
    };
    await phone.m.data.saveStory(story);
    // A database from before sync existed has no outbox rows: the first sync must find every row itself.
    await phone.m.data.db.outbox.clear();
    return { phone, words, story };
  }

  it('sends every word, review and story to the server unchanged', async () => {
    const { phone, words, story } = await oldDevice('old');
    const before = await localRows(phone);
    expect(before.size).toBe(1 + 3 + 6 + 1);
    await signInDirect(phone);
    await firstSync(phone);

    const accountId = phone.info?.accountId as string;
    const remote = await server.rows(accountId);
    expect(remote.size).toBe(before.size);
    for (const [key, row] of before) expect(remote.get(key)?.row, key).toEqual(row);
    expect(remote.get(`stories:${story.id}`)?.row).toEqual(JSON.parse(JSON.stringify(story)));
    expect((remote.get(`words:${(words[1] as Word).id}`)?.row as Word).english).toBe('book (edited)');
    // The device's own rows were not changed by the sync either.
    expect(await localRows(phone)).toEqual(before);
    await expectInStep(phone);
  });

  it.each([
    ['the device with the later edit signs in first', true],
    ['the device with the later edit signs in second', false],
  ])('when both hold the same ids (export and import), the newer row survives: %s', async (_name, newerFirst) => {
    const a = await boot(server.device('a'));
    const learner = await a.m.data.ensureDefaultLearner('Me');
    const word = await a.m.data.addWord(learner.id, wordInput(MELEKH, 'king'));
    later();
    // The same learner, word and reviews move to the other device by export and import.
    const file = await a.m.exportImport.exportLearner(learner.id);
    const b = await boot(server.device('b'));
    later();
    await b.m.exportImport.importLearner(JSON.parse(JSON.stringify(file)));
    expect(await localRows(b)).toEqual(await localRows(a));

    // b edits the word, then a edits it later; b grades the card last of all.
    later();
    await onPhone(b, () => b.m.data.updateWord(word.id, { english: 'king (b)' }));
    later();
    await onPhone(a, () => a.m.data.updateWord(word.id, { english: 'king (a, newer)' }));
    later();
    const graded = await gradeOn(b, word.id, 5);

    const order = newerFirst ? [a, b] : [b, a];
    await signInDirect(order[0] as Phone);
    await firstSync(order[0] as Phone);
    later();
    await signInDirect(order[1] as Phone);
    await firstSync(order[1] as Phone);
    await syncNow(a);
    await syncNow(b);
    await syncNow(a);

    const accountId = (a.info as AccountInfo).accountId;
    expect(accountId).toBe((b.info as AccountInfo).accountId);
    for (const phone of [a, b]) {
      expect((await wordsOf(phone)).get(word.id)?.english).toBe('king (a, newer)');
      expect(await phone.m.data.db.reviews.get(graded.id)).toMatchObject({ repetitions: 5 });
      expect(await phone.m.data.db.learners.count()).toBe(1);
      await expectInStep(phone);
    }
    expect((await server.liveRows<Word>(accountId, 'words')).get(word.id)?.english).toBe('king (a, newer)');
    expect((await server.liveRows<ReviewState>(accountId, 'reviews')).get(graded.id)?.repetitions).toBe(5);
  });

  /** A device whose first upload stops after its learner and words are sent and before any review. */
  async function halfUploaded(words: number): Promise<{ a: Phone; ids: string[]; graded: ReviewState[] }> {
    const a = await boot(server.device('a'));
    const learner = await a.m.data.ensureDefaultLearner('Me');
    const ids: string[] = [];
    for (let i = 0; i < words; i += 1) ids.push((await a.m.data.addWord(learner.id, wordInput(`${SEFER}${i}`, `word ${i}`))).id);
    later();
    const graded: ReviewState[] = [];
    for (const id of ids.slice(0, 5)) graded.push(await gradeOn(a, id, 3));
    await signInDirect(a);
    // The first push (the learner and the words fill it exactly) goes through; every later one is cut.
    let pushes = 0;
    a.device.gate = (call) => (call.method === 'POST' && call.path === '/api/sync' ? ++pushes === 1 : true);
    await expect(firstSync(a)).rejects.toMatchObject({ code: 'offline' });
    return { a, ids, graded };
  }

  it('lets a second device sign in while the first still uploads (words sent, reviews not yet) and both end with the real review progress', async () => {
    const { a, ids, graded } = await halfUploaded(MAX_PUSH_CHANGES - 1);
    const accountId = (a.info as AccountInfo).accountId;
    // Precondition: the server holds the learner and the words, and not one review.
    expect(await server.liveRows(accountId, 'words')).toHaveProperty('size', ids.length);
    expect((await server.liveRows(accountId, 'reviews')).size).toBe(0);

    later();
    const b = await boot(server.device('b'));
    await signInDirect(b);
    await firstSync(b);
    await syncNow(b);
    // b has the words and only blank reviews, which it never sends.
    expect(await b.m.data.db.words.count()).toBe(ids.length);
    const blanks = await b.m.data.db.reviews.toArray();
    expect(blanks).toHaveLength(ids.length * 2);
    expect(blanks.every((r) => r.repetitions === 0)).toBe(true);
    expect(await b.m.data.db.outbox.count()).toBe(0);
    expect((await server.liveRows(accountId, 'reviews')).size).toBe(0);

    // a comes back and finishes; b catches up.
    later();
    a.device.gate = undefined;
    await firstSync(a);
    later();
    await syncNow(b);

    const real = await server.liveRows<ReviewState>(accountId, 'reviews');
    expect(real.size).toBe(ids.length * 2);
    for (const review of graded) {
      expect(real.get(review.id)).toMatchObject({ repetitions: 3 });
      expect(await b.m.data.db.reviews.get(review.id)).toMatchObject({ repetitions: 3, lastReviewedAt: review.lastReviewedAt });
    }
    // Not only the graded five: every review on b is the one a holds, and the server holds the same.
    expect(await localRows(b)).toEqual(await localRows(a));
    await expectInStep(b);
    await expectInStep(a);
  });

  it('applies a word edit that another device pushed during the extra review pull on the next run, and says so', async () => {
    const { a, ids } = await halfUploaded(MAX_PUSH_CHANGES - 1);
    const accountId = (a.info as AccountInfo).accountId;
    const b = await boot(server.device('b'));
    await signInDirect(b);
    await firstSync(b);
    const target = ids[7] as string;
    const position = await b.m.account.loadPullPosition();
    expect(position).toBeGreaterThan(0);

    // While b makes its extra pull from the start (it has blank reviews), a edits a word and finishes.
    let released = 0;
    b.device.gate = async (call) => {
      if (call.method === 'GET' && call.path === '/api/sync' && call.query.includes('since=0')) {
        released += 1;
        a.device.gate = undefined;
        later();
        await onPhone(a, () => a.m.data.updateWord(target, { english: 'edited during the pull' }));
        await firstSync(a);
      }
      return true;
    };
    later();
    await syncNow(b);
    b.device.gate = undefined;
    expect(released).toBe(1);

    // Precondition: the edit is on the server and past b's saved position, and b has not applied it.
    expect((await server.liveRows<Word>(accountId, 'words')).get(target)?.english).toBe('edited during the pull');
    expect((await wordsOf(b)).get(target)?.english).toBe('word 7');
    expect(await b.m.account.loadPullPosition()).toBeLessThan(await server.lastSeq(accountId));
    // The reviews of the extra pull did arrive.
    expect((await b.m.data.db.reviews.get(`${target}:he-en`))?.dueAt).toBe((await a.m.data.db.reviews.get(`${target}:he-en`))?.dueAt);
    const appliedBefore = b.applied.count;

    later();
    await syncNow(b);
    expect((await wordsOf(b)).get(target)?.english).toBe('edited during the pull');
    await waitFor(() => expect(b.applied.count).toBeGreaterThan(appliedBefore), WAIT);
    await expectInStep(b);
  });
});

describe('R5: a slow clock and an ended session', () => {
  it('still delivers an edit from a device whose clock is 10 minutes slow', async () => {
    const a = await signedInPhone('a');
    const b = await signedInPhone('b', -10 * 60_000);
    const word = await addWordOn(a, MELEKH, 'king');
    await syncNow(a);
    await syncNow(b);
    const created = (await server.rows(a.info?.accountId as string)).get(`words:${word.id}`)?.changedAt as string;

    later(60_000);
    // Precondition: b's own clock reads earlier than the time the word was created at.
    const bNow = await onPhone(b, async () => Date.now());
    expect(bNow).toBeLessThan(Date.parse(created));
    await onPhone(b, () => b.m.data.updateWord(word.id, { english: 'king (slow b)' }));
    await syncNow(b);
    const stored = (await server.rows(a.info?.accountId as string)).get(`words:${word.id}`);
    expect((stored?.row as Word).english).toBe('king (slow b)');
    expect(Date.parse(stored?.changedAt as string)).toBeGreaterThan(Date.parse(created));

    await syncNow(a);
    expect((await wordsOf(a)).get(word.id)?.english).toBe('king (slow b)');
    await expectInStep(a);
  });

  it('keeps the app usable when the session has ended, and signing in again sends what was waiting', async () => {
    const phone = server.device('phone');
    const first = await boot(phone);
    // A word from before accounts, so the app has something to show and send.
    const learner = await first.m.data.ensureDefaultLearner('Me');
    await first.m.data.addWord(learner.id, wordInput(MELEKH, 'king'));
    const user = userEvent.setup();
    openApp(first);
    await signInThroughScreen(user);
    await appShown();
    const accountId = (await first.m.account.loadAccount())?.accountId as string;
    await serverHasWords(accountId, 1);

    // Thirty-one days later the session is over. The learner adds a word without noticing.
    server.clock.tick(31 * DAY_MS);
    await addWordThroughForm(user, SEFER, 'book');
    await goTo(user, 'Settings');
    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText('You are signed out', undefined, WAIT)).toBeInTheDocument();
    expect(phone.callsTo('GET', '/api/sync').some((call) => call.status === 401) || phone.callsTo('POST', '/api/sync').some((call) => call.status === 401)).toBe(true);
    expect((await server.liveRows(accountId, 'words')).size).toBe(1);

    // Still usable while signed out: the words are there and a new one can be added.
    await goTo(user, 'Words');
    expect(wordListHebrew()).toEqual([MELEKH, SEFER].sort());
    await addWordThroughForm(user, BAYIT, 'house');
    expect(await first.m.data.db.words.count()).toBe(3);
    expect((await server.liveRows(accountId, 'words')).size).toBe(1);

    // Sign in again from the notice: the code step, then everything that waited goes up.
    await user.click(screen.getByRole('button', { name: 'Sign in again' }));
    const field = await screen.findByRole('textbox', { name: 'Code' });
    await waitFor(() => expect(server.mails.length).toBe(2), WAIT);
    await user.type(field, server.codeFor(EMAIL));
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await serverHasWords(accountId, 3);
    await waitFor(() => expect(screen.queryByText('You are signed out')).not.toBeInTheDocument(), WAIT);
    expect(wordListHebrew()).toEqual([BAYIT, MELEKH, SEFER].sort());
    expect(await first.m.data.db.outbox.count()).toBe(0);
  });
});

describe('R6: a Hebrew word looked up through the screen', () => {
  const MARKS = '&rlm;';
  function entry(hebrew: string, pos: string, meaning: string, root?: string): string {
    const rootRow = root === undefined ? '' : `<div class="verb-search-root"><span class="verb-search-label">Root: </span><a href="/r/">${root}</a></div>`;
    return (
      `<div class="verb-search-result" onclick="x"><div class="verb-search-data">` +
      `<div class="verb-search-lemma"><span><a href="/dict/1-x/"><span class="menukad">${hebrew}</span></a></span></div>` +
      rootRow +
      `<div class="verb-search-binyan"><span class="verb-search-label">Part of speech: </span>${pos}</div>` +
      `<div class="verb-search-meaning">${meaning}</div></div>` +
      `<div class="verb-search-forms"><div class="vf-search-result"><div class="vf-search-hebrew"><div><span><a href="/dict/9/#f"><span class="menukad">${hebrew}!${MARKS}</span></a> <span class="transcription">made-up</span></span></div></div></div></div></div>`
    );
  }
  // Invented words and glosses in the markup of Pealim's pages.
  const GEFEL = 'גֶּפֶל';
  const LIZMOL = 'לִזְמוֹל';

  it('adds the word and a variation, and both reach the second device', async () => {
    server.pealimPages.set(
      GEFEL,
      `<div class="results-by-verb"><div class="search-heading">Results</div>${entry(GEFEL, 'noun – ketel pattern, masculine', 'gleb')}\n${entry(LIZMOL, "verb – <b>PA'AL</b>", 'to blorp', 'ז - מ - ל')}</div>`,
    );
    const phone = server.device('phone');
    const laptop = server.device('laptop');
    const first = await boot(phone);
    const user = userEvent.setup();
    openApp(first);
    await signInThroughScreen(user);
    // A first sign-in with no words opens the guide by itself; the learner leaves it for the word list.
    await screen.findByRole('heading', { level: 1, name: 'Guide' }, WAIT);
    await goTo(user, 'Words');
    await user.click(screen.getByRole('link', { name: 'Import words' }));
    await user.type(await screen.findByRole('textbox', { name: 'Words to look up' }), GEFEL);
    await user.click(screen.getByRole('button', { name: 'Look up' }));

    // The best match is ticked; the learner also ticks the variation.
    const boxes = await screen.findAllByRole('checkbox', undefined, WAIT);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toBeChecked();
    await user.click(boxes[1] as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Add 2 words' }));
    expect(await screen.findByText(/Added 2 words/, undefined, WAIT)).toBeInTheDocument();
    expect(server.pealimSearches).toEqual([GEFEL]);
    expect((await first.m.data.db.words.toArray()).map((w) => w.hebrew).sort()).toEqual([GEFEL, LIZMOL].sort());

    await syncFromSettings(user);
    const accountId = (await first.m.account.loadAccount())?.accountId as string;
    await serverHasWords(accountId, 2);
    cleanup();

    const second = await boot(laptop);
    openApp(second);
    await signInThroughScreen(user);
    await appShown();
    await waitFor(() => expect(wordListHebrew()).toEqual([GEFEL, LIZMOL].sort()), WAIT);
    const there = new Map((await second.m.data.db.words.toArray()).map((w) => [w.hebrew, w]));
    expect(there.get(GEFEL)).toMatchObject({ english: 'gleb' });
    expect(there.get(LIZMOL)?.english).toBe('to blorp');
    expect(await second.m.data.db.reviews.count()).toBe(4);
    expect(await second.m.data.db.learners.count()).toBe(1);
  });
});

describe('R7: deleting the account', () => {
  it('leaves the words on the device and empties the server', async () => {
    const phone = server.device('phone');
    const first = await boot(phone);
    const learner = await first.m.data.ensureDefaultLearner('Me');
    await first.m.data.addWord(learner.id, wordInput(MELEKH, 'king'));
    await first.m.data.addWord(learner.id, wordInput(SEFER, 'book'));
    const user = userEvent.setup();
    openApp(first);
    await signInThroughScreen(user);
    await appShown();
    const accountId = (await first.m.account.loadAccount())?.accountId as string;
    await serverHasWords(accountId, 2);
    // Precondition: the server holds rows, the account, its email link and a session.
    expect(await server.storedRowCount(accountId)).toBeGreaterThan(0);
    expect((await server.store.query('accounts', 'email')).entities).toHaveLength(1);
    expect((await server.store.query('sessions', 'session')).entities).toHaveLength(1);
    expect(phone.hasSession).toBe(true);

    await goTo(user, 'Settings');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete my account?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete my account' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' }, WAIT)).toBeInTheDocument();
    expect(screen.getByText(/Your account was deleted/)).toBeInTheDocument();

    // The words stay on the device and are no longer linked to an account.
    expect((await first.m.data.db.words.toArray()).map((w) => w.english).sort()).toEqual(['book', 'king']);
    expect(await first.m.account.loadAccount()).toBeNull();
    expect(await first.m.account.loadLink()).toBeNull();
    // The server holds nothing of the account.
    expect(await server.storedRowCount(accountId)).toBe(0);
    expect(await server.store.get('accounts', 'account', accountId)).toBeUndefined();
    expect((await server.store.query('accounts', 'email')).entities).toEqual([]);
    expect((await server.store.query('sessions', 'session')).entities).toEqual([]);
    expect(phone.hasSession).toBe(false);
    // The old session no longer works.
    await expect(phone.api.me()).rejects.toMatchObject({ status: 401, code: 'signed-out' });
  });
});

// ---------------------------------------------------------------------------
// A short version of the multi-device simulation: fixed seeds, the real client and the real handlers.

/** A small seeded random number generator: the same seed always plays the same game. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SIM_SEEDS = 50;
const SIM_BUDGET_MS = 20_000;

/** Plays one game on 2 or 3 devices and returns what is wrong at the end (nothing, when all is well). */
async function simulate(seed: number): Promise<string[]> {
  server.clock.uninstall();
  server = new FakeServer();
  server.clock.install();
  const r = seeded(seed);
  const chance = (p: number) => r() < p;
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;
  const skewed = seed % 2 === 0;
  const phones: Phone[] = [];
  for (let i = 0; i < 2 + (seed % 3 === 0 ? 1 : 0); i += 1) {
    const device = server.device(`d${i}`);
    device.skewMs = skewed ? Math.floor((r() - 0.5) * 2 * 10 * 60_000) : 0;
    phones.push(await boot(device));
  }

  // What each edit was, by true time, for the "newest wins" check (only when no clock is off).
  const last = new Map<string, { at: number; value: string | null }>();
  const created = new Set<string>();
  const deleted = new Set<string>();
  let counter = 0;
  const note = (key: string, value: string | null) => {
    last.set(key, { at: server.clock.trueMs, value });
    if (value === null) deleted.add(key);
    else created.add(key);
  };

  async function edit(phone: Phone): Promise<void> {
    const { data } = phone.m;
    later(1 + Math.floor(r() * 5000));
    counter += 1;
    const value = `v${counter}`;
    const learners = await data.listLearners();
    const words = await data.db.words.toArray();
    const stories = await data.db.stories.toArray();
    const x = r();
    if (learners.length === 0) {
      await data.ensureDefaultLearner('Me');
    } else if (x < 0.4 || words.length === 0) {
      const learner = pick(learners);
      // A learner that a sync dropped meanwhile gets no word: the form shows only learners that exist.
      await data.db.transaction('rw', [data.db.learners, data.db.words, data.db.reviews, data.db.outbox, data.db.settings], async () => {
        if (!(await data.db.learners.get(learner.id))) return;
        const word = await data.addWord(learner.id, wordInput(MELEKH, value));
        note(`words:${word.id}`, value);
      });
    } else if (x < 0.6) {
      const word = pick(words);
      if (await data.updateWord(word.id, { english: value })) note(`words:${word.id}`, value);
    } else if (x < 0.68) {
      const word = pick(words);
      if (await data.db.words.get(word.id)) note(`words:${word.id}`, null);
      await data.deleteWord(word.id);
      deleted.add(`reviews:${word.id}:he-en`);
      deleted.add(`reviews:${word.id}:en-he`);
    } else if (x < 0.85) {
      const word = pick(words);
      const review = await data.db.reviews.get(`${word.id}:he-en`);
      if (review && (await data.db.words.get(word.id))) await data.saveReview({ ...review, repetitions: counter, lastReviewedAt: new Date().toISOString() });
    } else if (x < 0.93) {
      const learner = pick(learners);
      await data.db.transaction('rw', [data.db.learners, data.db.stories, data.db.outbox, data.db.settings], async () => {
        if (!(await data.db.learners.get(learner.id))) return;
        const id = data.newId();
        await data.saveStory({ id, learnerId: learner.id, title: value, lines: [], wordIds: [], source: 'pasted', createdAt: new Date().toISOString() });
        note(`stories:${id}`, value);
      });
    } else if (x < 0.96 && stories.length > 0) {
      const story = pick(stories);
      if (await data.db.stories.get(story.id)) note(`stories:${story.id}`, null);
      await data.deleteStory(story.id);
    } else if (words.length > 0) {
      const word = pick(words);
      if (await data.updateWord(word.id, { english: value })) note(`words:${word.id}`, value);
    }
  }

  // Before accounts: words on each device; sometimes the same ids on two devices (export and import);
  // sometimes no outbox at all (a database from before sync existed).
  for (const phone of phones) {
    await phone.m.data.ensureDefaultLearner('Me');
    const k = chance(0.3) ? 0 : Math.floor(r() * 8);
    for (let j = 0; j < k; j += 1) await onPhone(phone, () => edit(phone));
  }
  if (chance(0.5)) {
    const [one, two] = phones as [Phone, Phone];
    const learner = (await one.m.data.listLearners())[0];
    if (learner) {
      await two.m.exportImport.importLearner(JSON.parse(JSON.stringify(await one.m.exportImport.exportLearner(learner.id))));
      for (const phone of [one, two]) for (let j = 0; j < 3; j += 1) await onPhone(phone, () => edit(phone));
    }
  }
  for (const phone of phones) if (chance(0.5)) await phone.m.data.db.outbox.clear();
  // A word that never left a device is not "deleted on the server": the check below forgets those.
  for (const [key, entry] of [...last]) if (entry.value === null) last.delete(key);
  for (const phone of phones) await signInDirect(phone);

  async function sync(phone: Phone, wild: boolean): Promise<void> {
    const failure = wild ? pick([0, 0.1, 0.25]) : 0;
    let budget = wild ? 6 : 0;
    // Every request may be cut, and an edit may land between two requests of the run.
    phone.device.gate = async () => {
      if (budget > 0 && chance(0.25)) {
        budget -= 1;
        await edit(phone);
      }
      return !chance(failure);
    };
    try {
      const linked = await phone.m.account.loadLink();
      if (!linked && chance(0.6)) await onPhone(phone, () => phone.engine.firstSync(phone.info as AccountInfo)).catch((error: unknown) => {
        if ((error as { name?: string }).name !== 'ApiError') throw error;
      });
      else await onPhone(phone, () => phone.engine.syncNow());
    } finally {
      phone.device.gate = undefined;
    }
  }

  const steps = 8 + Math.floor(r() * 10);
  for (let step = 0; step < steps; step += 1) {
    const phone = pick(phones);
    later(Math.floor(r() * 600_000));
    if (chance(0.5)) await onPhone(phone, () => edit(phone));
    else await sync(phone, true);
  }
  const problems: string[] = [];
  for (let round = 0; round < 2; round += 1) {
    for (const phone of phones) {
      later(1000);
      await sync(phone, false);
      if (phone.engine.status().state !== 'idle') problems.push(`${phone.device.name} is ${phone.engine.status().state} after a clean sync`);
    }
  }

  const accountId = (phones[0] as Phone).info?.accountId as string;
  const live = new Map<string, unknown>();
  for (const [key, change] of await server.rows(accountId)) if (change.row !== null) live.set(key, change.row);
  for (const phone of phones) {
    const name = phone.device.name;
    const local = await localRows(phone);
    if ((await phone.m.data.db.outbox.count()) > 0) problems.push(`${name}: the outbox is not empty`);
    for (const [key, row] of live) {
      if (!local.has(key)) {
        // A review whose word is gone from the server is not expected.
        const wordId = (row as { wordId?: string }).wordId;
        if (key.startsWith('reviews:') && wordId !== undefined && !live.has(`words:${wordId}`)) continue;
        problems.push(`${name}: misses ${key}`);
      } else if (!isDeepStrictEqual(local.get(key), JSON.parse(JSON.stringify(row)))) problems.push(`${name}: ${key} differs from the server`);
    }
    for (const key of local.keys()) {
      if (live.has(key)) continue;
      if (key.startsWith('reviews:') && deleted.has(key)) continue;
      problems.push(`${name}: has ${key}, which is not on the server`);
    }
    for (const key of created) if (!deleted.has(key) && !local.has(key)) problems.push(`${name}: lost ${key}`);
    if (!skewed) {
      for (const [key, entry] of last) {
        if (key.startsWith('reviews:')) continue;
        const row = local.get(key) as { english?: string; title?: string } | undefined;
        const value = row === undefined ? null : (row.english ?? row.title ?? null);
        if (value !== entry.value) problems.push(`${name}: ${key} is ${String(value)}, the newest edit was ${String(entry.value)}`);
      }
    }
  }
  return problems;
}

describe('a short multi-device simulation', () => {
  it(`ends with the same rows on every device and on the server for ${SIM_SEEDS} fixed seeds, within ${SIM_BUDGET_MS / 1000} seconds`, async () => {
    const bad: string[] = [];
    const started = performance.now();
    for (let seed = 1; seed <= SIM_SEEDS; seed += 1) {
      const problems = await simulate(seed);
      if (problems.length > 0) bad.push(`seed ${seed}: ${problems.length} problems, first: ${problems.slice(0, 3).join(' | ')}`);
    }
    const took = performance.now() - started;
    console.info(`simulation: ${SIM_SEEDS} seeds took ${Math.round(took)} ms`);
    expect(bad).toEqual([]);
    expect(took).toBeLessThan(SIM_BUDGET_MS);
  }, 120_000);
});
