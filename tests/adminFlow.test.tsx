/// <reference types="node" />
// The admin site end to end: the real app (screens, routes, admin client) against the real API
// handlers over a memory store, through the fake server's `fetch`. Nothing here uses the network or
// a fixed wait: every step waits for the text that proves the step finished.

import { cleanup, render, screen, waitFor, within, act } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { createApiClient } from '../src/data/apiClient';
import { db } from '../src/data/db';
import type { AdminAccountDetail, AdminAccountList, SyncChange } from '../src/domain/api';
import { formatDay, formatMoment } from '../src/features/admin/accounts';
import { COUNTER_ROW } from '../api/src/lib/items';
import { ADMIN_EMAIL, DAY_MS, FakeServer, START_MS, type FakeDevice } from './helpers/fakeServer';

const WAIT = { timeout: 15_000, interval: 25 };
const OWNER = ADMIN_EMAIL;
const SYNCED = 'synced@example.com';
const NEVER = 'never@example.com';
const OLD = 'old@example.com';
const LEARNER = 'learner@example.com';
const HOUR_MS = 60 * 60 * 1000;

// Words, a story and a learner name that must never leave the account's own sync rows.
const CANARIES = ['מֶלֶךְ', 'Canary king', 'Canary story text', 'Canary Learner Name', 'Canary story title'];

vi.setConfig({ testTimeout: 60_000 });

let server: FakeServer;
let owner: FakeDevice;
/** The text of every answer of /api/manage/* the owner's browser received in this test. */
let manageAnswers: Array<{ path: string; status: number; text: string }>;

beforeEach(async () => {
  server = new FakeServer();
  server.clock.install();
  owner = server.device('owner');
  manageAnswers = [];
  vi.stubGlobal('fetch', recording(owner));
  await db.delete();
  await db.open();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  server.clock.uninstall();
  // A handler that threw was answered 500; no test here expects that.
  expect(server.errors).toEqual([]);
});

/** The device's connection, keeping what /api/manage/* answered. */
function recording(device: FakeDevice): typeof fetch {
  return async (input, init) => {
    const response = await device.fetch(input, init);
    const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'https://shoresh.example').pathname;
    if (path.startsWith('/api/manage/')) manageAnswers.push({ path, status: response.status, text: await response.clone().text() });
    return response;
  };
}

// --- the server's data ---

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const isoAt = (ms: number) => new Date(ms).toISOString();

/** A signed-in learner on the server, through the real sign-in code, without screens. */
async function signUp(name: string, email: string): Promise<{ device: FakeDevice; accountId: string }> {
  const device = server.device(name);
  await device.api.requestCode(email);
  const info = await device.api.verifyCode(email, server.codeFor(email));
  return { device, accountId: info.accountId };
}

/** An account row written straight to the store (an account that never synced, or old). */
async function seedAccount(row: string, email: string, createdMs: number, lastActiveMs: number | null, items = 0): Promise<void> {
  await server.store.write('accounts', {
    kind: 'insert',
    entity: { partition: 'account', row, email, createdAt: isoAt(createdMs), ...(lastActiveMs === null ? {} : { lastActiveOn: dayOf(lastActiveMs) }) },
  });
  if (items > 0) await server.store.write('items', { kind: 'insert', entity: { partition: row, row: COUNTER_ROW, live: items, last: items } });
}

function change(table: SyncChange['table'], id: string, row: Record<string, unknown> | null, at: number): SyncChange {
  return { table, id, changedAt: isoAt(at), row: row === null ? null : { id, ...row } };
}

/** An account that synced: one learner, 2 words (a third was deleted), one review and one story. Returns its id. */
async function seedSynced(): Promise<string> {
  const { device, accountId } = await signUp('synced', SYNCED);
  const at = server.clock.trueMs;
  await device.api.push(accountId, [
    change('learners', 'l1', { name: 'Canary Learner Name' }, at),
    change('words', 'w1', { hebrew: CANARIES[0], english: 'Canary king' }, at),
    change('words', 'w2', { hebrew: 'סֵפֶר', english: 'book' }, at),
    change('words', 'w3', { hebrew: 'בַּיִת', english: 'house' }, at),
    change('reviews', 'w1:he-en', { wordId: 'w1', repetitions: 3 }, at),
    change('stories', 's1', { title: 'Canary story title', text: 'Canary story text' }, at),
  ]);
  server.clock.tick(1000); // a change is never dated after the server's own time
  await device.api.push(accountId, [change('words', 'w3', null, at + 1000)]);
  return accountId;
}

/** The base set: owner (signed in by the test), synced, never synced, and old. Time is START_MS. */
async function seedBase(): Promise<{ syncedId: string }> {
  const syncedId = await seedSynced();
  await seedAccount('never-id', NEVER, START_MS - 10 * DAY_MS, null);
  await seedAccount('old-id', OLD, START_MS - 40 * DAY_MS, START_MS - 40 * DAY_MS);
  return { syncedId };
}

/** 30 more accounts; person i joined i*3 hours ago, was last active i days ago and has i*10 items. */
async function seedBulk(): Promise<void> {
  for (let i = 1; i <= 30; i += 1) {
    await seedAccount(`bulk-${i}`, `bulk${String(i).padStart(2, '0')}@example.com`, START_MS - i * 3 * HOUR_MS, START_MS - i * DAY_MS, i * 10);
  }
}

// --- the screens ---

function openApp(path = '/') {
  return render(<App router="memory" account="required" api={createApiClient(owner.fetch)} initialPath={path} />);
}

/** The header names the learner: the app's first load from the database has ended (see admin.test.tsx). */
async function appLoaded() {
  await within(await screen.findByRole('banner')).findByText('Me', { selector: 'bdi' }, WAIT);
}

async function signInThroughScreen(user: UserEvent, email: string, device = owner): Promise<void> {
  await user.type(await screen.findByRole('textbox', { name: 'Email' }), email);
  await user.click(screen.getByRole('button', { name: 'Send me a code' }));
  const field = await screen.findByRole('textbox', { name: 'Code' });
  await user.type(field, server.codeFor(email));
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  // A first sign-in with no words opens the Guide once: wait for it, so it cannot take over a later click.
  await screen.findByRole('heading', { level: 1, name: 'Guide' }, WAIT);
  await appLoaded();
  expect(device.hasSession).toBe(true);
}

/** Signs `email` in on the app's screens, then closes the app. The database keeps the sign-in. */
async function signedInOnScreens(email: string): Promise<void> {
  const user = userEvent.setup();
  openApp('/');
  await signInThroughScreen(user, email);
  cleanup();
}

async function goTo(user: UserEvent, label: 'Words' | 'Settings') {
  await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: label }));
  await screen.findByRole('heading', { level: 1, name: label });
}

/** Opens the accounts page as the signed-in owner, waiting for the table. */
async function accountsPage(path = '/admin'): Promise<UserEvent> {
  const user = userEvent.setup();
  openApp(path);
  await screen.findByRole('table', {}, WAIT);
  await appLoaded();
  return user;
}

function dataRows(): HTMLElement[] {
  return within(screen.getByRole('table')).getAllByRole('row').slice(1);
}

const cellsOf = (row: HTMLElement) => within(row).getAllByRole('cell').map((cell) => cell.textContent ?? '');
const emailsShown = () => dataRows().map((row) => (cellsOf(row)[0] ?? '').replace('Being deleted', ''));

function rowOf(email: string): HTMLElement {
  const row = dataRows().find((r) => (cellsOf(r)[0] ?? '').startsWith(email));
  if (!row) throw new Error(`no row for ${email}`);
  return row;
}

function totalOf(label: string): string {
  return screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent ?? '';
}

const resultCount = () => screen.getAllByRole('status').map((el) => el.textContent ?? '');

/** The list's answer the browser got last. */
function lastList(): AdminAccountList {
  const answer = [...manageAnswers].reverse().find((a) => a.path === '/api/manage/accounts' && a.status === 200);
  if (!answer) throw new Error('no list answer');
  return JSON.parse(answer.text) as AdminAccountList;
}

// ---------------------------------------------------------------------------

describe('R2 (SC1): the owner sees the totals and every account', () => {
  it('signs in, finds the Admin link in Settings, and sees four totals and a row per account', async () => {
    const { syncedId } = await seedBase();
    const user = userEvent.setup();
    openApp('/');
    await signInThroughScreen(user, OWNER);
    await goTo(user, 'Settings');
    const card = await screen.findByRole('region', { name: 'Admin' }, WAIT);
    expect(within(card).getByRole('link', { name: 'See accounts' })).toHaveAttribute('href', '/admin');
    cleanup();

    // The link is a plain link (a page load): the page opens afresh at its address.
    await accountsPage('/admin');
    expect(screen.getByRole('heading', { level: 1, name: 'Accounts' })).toBeInTheDocument();
    expect(totalOf('Accounts')).toBe('4');
    expect(totalOf('New, last 7 days')).toBe('2');
    expect(totalOf('New, last 30 days')).toBe('3');
    expect(totalOf('Active, last 7 days')).toBe('2');
    expect(emailsShown().sort()).toEqual([NEVER, OLD, OWNER, SYNCED]);
    expect(resultCount()).toContain('4 accounts');

    // One that synced words: its day, its 5 live rows (learner, 2 words, review, story) and its session.
    const synced = cellsOf(rowOf(SYNCED));
    expect(synced).toStrictEqual([SYNCED, formatMoment(new Date(START_MS).toISOString(), 'date'), formatDay(dayOf(START_MS)), '5', '1']);
    // One that never synced: no day recorded, no items, no session.
    const never = cellsOf(rowOf(NEVER));
    expect(never).toStrictEqual([NEVER, formatMoment(isoAt(START_MS - 10 * DAY_MS), 'date'), 'Not recorded yet', '0', '0']);
    // An old one is in the list but in no total.
    expect(cellsOf(rowOf(OLD))[2]).toBe(formatDay(dayOf(START_MS - 40 * DAY_MS)));
    // The answer behind the page carries the same account id the detail page uses.
    expect(lastList().accounts.find((a) => a.email === SYNCED)?.accountId).toBe(syncedId);
  });
});

describe('R3 (SC2): search, sort, paging and opening an account', () => {
  beforeEach(async () => {
    await seedBase();
    await seedBulk();
    await signedInOnScreens(OWNER);
  });

  it('pages 34 accounts by 25, newest first, and Next and Previous move between pages', async () => {
    const user = await accountsPage();
    expect(totalOf('Accounts')).toBe('34');
    expect(dataRows()).toHaveLength(25);
    // Newest first: the two that joined now (by email), then bulk01 (3 hours ago), bulk02, ...
    expect(emailsShown().slice(0, 4)).toEqual([OWNER, SYNCED, 'bulk01@example.com', 'bulk02@example.com']);
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
    expect(dataRows()).toHaveLength(9);
    expect(emailsShown().slice(-2)).toEqual([NEVER, OLD]);

    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument();
    expect(dataRows()).toHaveLength(25);
  });

  it('searches by email, ignoring case, and says how many matched', async () => {
    const user = await accountsPage();
    await user.type(screen.getByRole('searchbox', { name: 'Search by email' }), 'BULK3');
    await waitFor(() => expect(emailsShown()).toEqual(['bulk30@example.com']));
    expect(resultCount()).toContain('1 of 34 accounts');

    await user.clear(screen.getByRole('searchbox', { name: 'Search by email' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search by email' }), 'nobody-like-this');
    expect(await screen.findByText('No account matches “nobody-like-this”.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    await waitFor(() => expect(dataRows()).toHaveLength(25));
  });

  it('sorts by joined, last active and items, both ways, with the unknown ones last', async () => {
    const user = await accountsPage();
    const sortBy = (label: string) => user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), label);
    const firstThree = () => emailsShown().slice(0, 3);
    const lastTwo = async () => {
      await user.click(screen.getByRole('button', { name: 'Next' }));
      await screen.findByText('Page 2 of 2');
      return emailsShown().slice(-2);
    };
    await sortBy('Oldest first');
    await waitFor(() => expect(firstThree()).toEqual([OLD, NEVER, 'bulk30@example.com']));
    expect(await lastTwo()).toEqual([SYNCED, OWNER]); // the owner signed in a second later

    await sortBy('Recently active');
    await waitFor(() => expect(firstThree()).toEqual([OWNER, SYNCED, 'bulk01@example.com']));
    expect(await lastTwo()).toEqual([OLD, NEVER]); // never recorded: last

    await sortBy('Least recently active');
    await waitFor(() => expect(firstThree()).toEqual([OLD, 'bulk30@example.com', 'bulk29@example.com']));
    expect(await lastTwo()).toEqual([SYNCED, NEVER]); // never recorded: still last

    await sortBy('Most items');
    await waitFor(() => expect(firstThree()).toEqual(['bulk30@example.com', 'bulk29@example.com', 'bulk28@example.com']));

    await sortBy('Fewest items');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveValue('fewest'));
    expect(await lastTwo()).toEqual(['bulk29@example.com', 'bulk30@example.com']);
  });

  it('opens one account to see its counts by kind, and Back keeps the search and sort', async () => {
    const user = await accountsPage();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Most items');
    await user.type(screen.getByRole('searchbox', { name: 'Search by email' }), 'sync');
    await waitFor(() => expect(emailsShown()).toEqual([SYNCED]));

    await user.click(within(rowOf(SYNCED)).getByRole('link', { name: SYNCED }));
    expect(await screen.findByRole('heading', { level: 1, name: SYNCED }, WAIT)).toBeInTheDocument();
    const fact = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;
    expect(fact('Learners')).toBe('1');
    expect(fact('Words')).toBe('2'); // the third was deleted
    expect(fact('Reviews')).toBe('1');
    expect(fact('Stories')).toBe('1');
    expect(fact('Synced items')).toBe('5');
    expect(fact('Active sessions')).toBe('1');
    expect(fact('Last active')).toBe(formatDay(dayOf(START_MS)));
    expect(fact('Last change synced')).toBe(formatMoment(isoAt(START_MS + 1000), 'datetime'));

    await user.click(screen.getByRole('link', { name: 'Accounts' }));
    expect(await screen.findByRole('searchbox', { name: 'Search by email' }, WAIT)).toHaveValue('sync');
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveValue('most');
    await waitFor(() => expect(emailsShown()).toEqual([SYNCED]));
    expect(resultCount()).toContain('1 of 34 accounts');
  });

  it('Back keeps the page too', async () => {
    const user = await accountsPage();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Page 2 of 2');
    await user.click(within(rowOf(NEVER)).getByRole('link', { name: NEVER }));
    expect(await screen.findByRole('heading', { level: 1, name: NEVER }, WAIT)).toBeInTheDocument();
    expect(screen.getByText('Nothing synced yet')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Accounts' }));
    expect(await screen.findByText('Page 2 of 2', {}, WAIT)).toBeInTheDocument();
    expect(dataRows()).toHaveLength(9);
  });
});

describe('R4 (SC3): who is let in', () => {
  it('shows a signed-in non-admin "Page not found" at /admin and at an account address, with no Admin link, and the API says 403', async () => {
    const { syncedId } = await seedBase();
    await signedInOnScreens(LEARNER);

    // Settings: no Admin card, after the access question was answered.
    const user = userEvent.setup();
    openApp('/');
    await appLoaded();
    await goTo(user, 'Settings');
    await waitFor(() => expect(owner.callsTo('GET', '/api/manage/access')[0]?.status).toBe(200));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(JSON.parse(manageAnswers.find((a) => a.path === '/api/manage/access')?.text ?? '{}')).toStrictEqual({ admin: false });
    expect(screen.queryByRole('region', { name: 'Admin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See accounts' })).not.toBeInTheDocument();
    cleanup();

    for (const path of ['/admin', `/admin/accounts/${syncedId}`]) {
      openApp(path);
      expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' }, WAIT)).toBeInTheDocument();
      expect(screen.getByText('There is nothing at this address.')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Accounts' })).not.toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(SYNCED);
      await appLoaded();
      cleanup();
    }
    // The server said no, once for each page, and gave nothing away.
    const refused = manageAnswers.filter((a) => a.status === 403);
    expect(refused.map((a) => a.path)).toEqual(['/api/manage/accounts', '/api/manage/account']);
    for (const answer of refused) expect(JSON.parse(answer.text)).toStrictEqual({ code: 'forbidden' });
  });

  it('shows the owner the same when adminEmails is removed from the server, and Words still works', async () => {
    await seedBase();
    await signedInOnScreens(OWNER);
    // Precondition: with the setting the owner is an admin.
    await accountsPage();
    cleanup();

    delete (server.deps as { adminEmails?: ReadonlySet<string> }).adminEmails;

    const user = userEvent.setup();
    openApp('/');
    await appLoaded();
    await goTo(user, 'Settings');
    await waitFor(() => expect(owner.callsTo('GET', '/api/manage/access').at(-1)?.status).toBe(200));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(JSON.parse(manageAnswers.filter((a) => a.path === '/api/manage/access').at(-1)?.text ?? '{}')).toStrictEqual({ admin: false });
    expect(screen.queryByRole('link', { name: 'See accounts' })).not.toBeInTheDocument();
    cleanup();

    openApp('/admin');
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' }, WAIT)).toBeInTheDocument();
    expect(manageAnswers.at(-1)?.status).toBe(403);
    // The rest of the app works as before.
    await appLoaded();
    await goTo(user, 'Words');
    expect(screen.getByRole('heading', { level: 1, name: 'Words' })).toBeInTheDocument();
  });

  it('answers 401 signed-out to a call without a session', async () => {
    const stranger = server.device('stranger');
    const answer = await stranger.fetch('/api/manage/accounts');
    expect(answer.status).toBe(401);
    expect(await answer.json()).toStrictEqual({ code: 'signed-out' });
  });
});

describe('R5 (SC4): no answer holds learner content', () => {
  it('keeps every word, story and learner name out of every /api/manage answer, and out of the pages', async () => {
    const { syncedId } = await seedBase();
    // Precondition: the account really holds the canaries on the server.
    const stored = JSON.stringify([...(await server.rows(syncedId)).values()]);
    for (const canary of CANARIES) expect(stored).toContain(canary);

    await signedInOnScreens(OWNER);
    // Settings asks who is an admin.
    const settings = userEvent.setup();
    openApp('/');
    await appLoaded();
    await goTo(settings, 'Settings');
    await screen.findByRole('link', { name: 'See accounts' }, WAIT);
    cleanup();
    const user = await accountsPage();
    await user.click(within(rowOf(SYNCED)).getByRole('link', { name: SYNCED }));
    await screen.findByRole('heading', { level: 1, name: SYNCED }, WAIT);
    await screen.findByText('Synced items');

    const answers = manageAnswers.filter((a) => a.status === 200);
    expect(answers.map((a) => a.path)).toEqual(expect.arrayContaining(['/api/manage/access', '/api/manage/accounts', '/api/manage/account']));
    for (const answer of answers) for (const canary of CANARIES) expect(answer.text).not.toContain(canary);
    expect(document.body.textContent).not.toContain('Canary');
    expect(document.body.textContent).not.toContain(CANARIES[0]);

    // Only the named fields leave the server.
    const keys = (path: string) => Object.keys(JSON.parse(answers.find((a) => a.path === path)?.text ?? '{}') as object).sort();
    expect(keys('/api/manage/access')).toStrictEqual(['admin']);
    expect(keys('/api/manage/accounts')).toStrictEqual(['accounts', 'generatedAt', 'truncated']);
    const detail = JSON.parse(answers.find((a) => a.path === '/api/manage/account')?.text ?? '{}') as AdminAccountDetail;
    expect(Object.keys(detail).sort()).toStrictEqual(
      ['accountId', 'counts', 'deleting', 'email', 'generatedAt', 'items', 'joinedAt', 'lastActiveOn', 'lastChangeAt', 'sessions'],
    );
    expect(Object.keys(detail.counts).sort()).toStrictEqual(['learners', 'reviews', 'stories', 'words']);
    for (const item of lastList().accounts) {
      expect(Object.keys(item).sort()).toStrictEqual(['accountId', 'deleting', 'email', 'items', 'joinedAt', 'lastActiveOn', 'sessions']);
    }
  });
});

describe('R6 (SC5): using the app on a later UTC day changes "Last active"', () => {
  it('moves the day of an account that used the app on a later day, and not on the same day', async () => {
    const { device } = await signUp('later', 'later@example.com');
    await signedInOnScreens(OWNER);
    const today = formatDay(dayOf(START_MS));
    const user = await accountsPage();
    expect(cellsOf(rowOf('later@example.com'))[2]).toBe(today);

    // Three hours later is the same UTC day (it is 09:00): nothing changes.
    server.clock.tick(3 * HOUR_MS);
    await device.api.me();
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(owner.callsTo('GET', '/api/manage/accounts')).toHaveLength(2));
    await screen.findByRole('button', { name: 'Refresh' });
    await waitFor(() => expect(manageAnswers.filter((a) => a.path === '/api/manage/accounts')).toHaveLength(2));
    expect(cellsOf(rowOf('later@example.com'))[2]).toBe(today);

    // Two days later it is another UTC day: using the app records it.
    server.clock.tick(2 * DAY_MS);
    await device.api.me();
    const later = formatDay(dayOf(START_MS + 2 * DAY_MS + 3 * HOUR_MS));
    expect(later).not.toBe(today);
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(cellsOf(rowOf('later@example.com'))[2]).toBe(later), WAIT);
    // The owner used the app too (the page load): the owner's day moved with it.
    expect(cellsOf(rowOf(OWNER))[2]).toBe(later);
  });
});

describe('R7 (SC8): offline and signed-out', () => {
  it('shows the offline message on the first load, and "Try again" shows the page once back online', async () => {
    await seedBase();
    await signedInOnScreens(OWNER);
    owner.online = false;
    const user = userEvent.setup();
    openApp('/admin');
    const alert = await screen.findByRole('alert', {}, WAIT);
    expect(alert).toHaveTextContent('You are offline. Connect to the internet, then try again.');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    owner.online = true;
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table', {}, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(totalOf('Accounts')).toBe('4');
    await appLoaded();
  });

  it('keeps the list when a refresh fails offline, and "Try again" refreshes it', async () => {
    await seedBase();
    await signedInOnScreens(OWNER);
    const user = await accountsPage();
    expect(dataRows()).toHaveLength(4);
    await signUp('new', 'new@example.com');

    owner.online = false;
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    const alert = await screen.findByRole('alert', {}, WAIT);
    expect(alert).toHaveTextContent('You are offline');
    expect(dataRows()).toHaveLength(4); // what was shown stays

    owner.online = true;
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(dataRows()).toHaveLength(5), WAIT);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(emailsShown()).toContain('new@example.com');
  });

  it('shows the signed-out message when the session ended, with a way to sign in again', async () => {
    await seedBase();
    await signedInOnScreens(OWNER);
    const user = await accountsPage();
    // The owner's session ends on the server.
    const sessions = await server.store.query('sessions', 'session', { limit: 1000 });
    const mine = sessions.entities.filter((s) => typeof s.accountId === 'string');
    expect(mine.length).toBeGreaterThan(0);
    for (const s of mine) await server.store.write('sessions', { kind: 'delete', entity: { partition: 'session', row: s.row } });

    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    const alert = await screen.findByRole('alert', {}, WAIT);
    expect(alert).toHaveTextContent('Your sign-in has ended. Sign in again to see this page.');
    // A full page load of this page (the memory router leaves the window at "/").
    expect(within(alert).getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', `${window.location.pathname}${window.location.search}`);
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(manageAnswers.at(-1)?.status).toBe(401);
  });
});

describe('R8: an account its learner deleted', () => {
  it('is gone from the list after "Refresh", and its page says it no longer exists', async () => {
    await seedBase();
    const { device, accountId } = await signUp('leaving', LEARNER);
    await signedInOnScreens(OWNER);
    const user = await accountsPage();
    expect(emailsShown()).toContain(LEARNER); // precondition
    expect(totalOf('Accounts')).toBe('5');

    await device.api.deleteAccount(accountId);
    // Not before "Refresh": the page shows what it loaded.
    expect(emailsShown()).toContain(LEARNER);

    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(emailsShown()).not.toContain(LEARNER), WAIT);
    expect(totalOf('Accounts')).toBe('4');
    expect(resultCount()).toContain('4 accounts');
    cleanup();

    openApp(`/admin/accounts/${accountId}`);
    expect(await screen.findByText('This account no longer exists.', {}, WAIT)).toBeInTheDocument();
    await appLoaded();
  });
});

describe('R9: the real accounts page and account page are accessible', () => {
  beforeEach(async () => {
    await seedBase();
    await seedBulk();
    await signedInOnScreens(OWNER);
  });

  function expectAccessible(): void {
    // One h1.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    // Every control has a name.
    const controls = [
      ...screen.queryAllByRole('button'),
      ...screen.queryAllByRole('link'),
      ...screen.queryAllByRole('combobox'),
      ...screen.queryAllByRole('searchbox'),
      ...screen.queryAllByRole('textbox'),
    ];
    expect(controls.length).toBeGreaterThan(5);
    for (const control of controls) expect(control).toHaveAccessibleName();
    // Ids are unique.
    const ids = Array.from(document.querySelectorAll('[id]'), (el) => el.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  }

  it('on the accounts page', async () => {
    await accountsPage();
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument(); // the pager is part of the page
    expect(within(screen.getByRole('table')).getAllByRole('columnheader').length).toBe(5);
    expectAccessible();
  });

  it('on the account page', async () => {
    const user = await accountsPage();
    await user.click(within(rowOf(SYNCED)).getByRole('link', { name: SYNCED }));
    await screen.findByRole('heading', { level: 1, name: SYNCED }, WAIT);
    await screen.findByText('Synced items');
    expectAccessible();
  });
});
