// The sign-in gate, the first sync, another account's words, an ended session, sign-out and
// deletion, all on the real <App> with a fake API client (nothing touches the network).

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { ApiError, type ApiClient } from '../../data/apiClient';
import { addLearner, addWord, db } from '../../data/db';
import type { AccountInfo, ApiErrorCode, SyncChange } from '../../domain/api';
import { APP_BUILD, APP_VERSION, UPDATED_KEY } from '../../state/appUpdate';
import { loadAccount, loadLink, saveLink, saveSignedIn } from '../../state/account';
import { whenIdle } from '../../state/busy';
import { messageForCode } from './SignInPage';

const SEFER = 'סֵפֶר'; // book
const MELEKH = 'מֶלֶךְ'; // king
const CODE = '123456';
const LATER = '2026-12-10T00:00:00.000Z';

function infoFor(email: string): AccountInfo {
  return { accountId: `acct-${email.split('@')[0]}`, email, sessionEndsAt: '2027-01-01T00:00:00.000Z' };
}
const A = infoFor('a@example.com');
const B = infoFor('b@example.com');

function learnerChange(id: string, name: string): SyncChange {
  return { table: 'learners', id, changedAt: LATER, row: { id, name, createdAt: LATER } };
}

function wordChange(id: string, learnerId: string, hebrew: string, english: string): SyncChange {
  const row = { id, learnerId, hebrew, searchKey: hebrew, english, partOfSpeech: 'noun', tags: [], createdAt: LATER, updatedAt: LATER };
  return { table: 'words', id, changedAt: LATER, row };
}

interface Fake {
  api: ApiClient & { [K in keyof ApiClient]: ReturnType<typeof vi.fn> };
  server: { rows: SyncChange[]; pushed: SyncChange[] };
}

/** A client whose server holds `server.rows`; each method is a mock a test can change. */
function makeApi(): Fake {
  const server = { rows: [] as SyncChange[], pushed: [] as SyncChange[] };
  const api = {
    requestCode: vi.fn(async () => undefined),
    verifyCode: vi.fn(async (email: string, code: string) => {
      if (code !== CODE) throw new ApiError(400, 'wrong-code');
      return infoFor(email);
    }),
    me: vi.fn(async () => A),
    signOut: vi.fn(async () => undefined),
    push: vi.fn(async (_id: string, changes: SyncChange[]) => {
      server.pushed.push(...changes);
      return { seq: server.pushed.length, rejected: [] };
    }),
    pull: vi.fn(async () => ({ changes: server.rows, seq: server.rows.length })),
    deleteAccount: vi.fn(async () => ({ done: true })),
    lookUpPealim: vi.fn(async (word: string) => ({ word, matches: [], others: [] })),
  };
  return { api: api as unknown as Fake['api'], server };
}

const offline = () => Promise.reject(new ApiError(0, 'offline'));
const signedOut = () => Promise.reject(new ApiError(401, 'signed-out'));

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Words on this device that belong to `info` and are in step with it. */
async function seedLinked(info: AccountInfo, hebrew = SEFER, english = 'book', signedIn = true) {
  const me = await addLearner('Me');
  const word = await addWord(me.id, { hebrew, english, partOfSpeech: 'noun', tags: [] });
  await db.outbox.clear();
  await saveLink({ accountId: info.accountId, email: info.email, since: 0 });
  if (signedIn) await saveSignedIn(info);
  return { me, word };
}

function renderApp(fake: Fake, path = '/') {
  return render(<App router="memory" account="required" api={fake.api} initialPath={path} />);
}

/** The app is up: its header names the active learner (the state has loaded). */
async function appShown() {
  const banner = await screen.findByRole('banner');
  await within(banner).findByText(/^[^…]+$/, { selector: 'bdi' });
  return banner;
}

async function typeEmail(user: ReturnType<typeof userEvent.setup>, email: string) {
  await user.type(await screen.findByRole('textbox', { name: 'Email' }), email);
  await user.click(screen.getByRole('button', { name: 'Send me a code' }));
}

async function enterCode(user: ReturnType<typeof userEvent.setup>, code = CODE) {
  const field = await screen.findByRole('textbox', { name: 'Code' });
  await user.clear(field);
  await user.type(field, code);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('the sign-in screen', () => {
  it('signs in with an email and a code, then shows the address that was opened, with no spare learner', async () => {
    const fake = makeApi();
    fake.server.rows = [learnerChange('l-dana', 'Dana'), wordChange('w1', 'l-dana', SEFER, 'book')];
    const user = userEvent.setup();
    renderApp(fake, '/settings');

    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();

    await typeEmail(user, 'a@example.com');
    const code = await screen.findByRole('textbox', { name: 'Code' });
    expect(code).toHaveFocus();
    expect(code).toHaveAttribute('inputmode', 'numeric');
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    expect(fake.api.requestCode).toHaveBeenCalledWith('a@example.com');

    await user.click(code);
    await user.paste('123 456');
    expect(code).toHaveValue(CODE);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(fake.api.verifyCode).toHaveBeenCalledWith('a@example.com', CODE);
    expect(await within(await appShown()).findByText('Dana', { selector: 'bdi' })).toBeInTheDocument();
    expect((await db.learners.toArray()).map((l) => l.name)).toEqual(['Dana']);
    expect(await loadAccount()).toEqual(A);
    expect(await loadLink()).toEqual({ accountId: A.accountId, email: A.email });
  });

  it('shows the sign-in screen at any address, and the address once signed in', async () => {
    const fake = makeApi();
    const user = userEvent.setup();
    renderApp(fake, '/roots');
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    await typeEmail(user, 'a@example.com');
    await enterCode(user);
    expect(await screen.findByRole('heading', { name: 'Roots' })).toBeInTheDocument();
    await appShown();
  });

  it('asks for an address before sending, and moves focus to the field', async () => {
    const fake = makeApi();
    const user = userEvent.setup();
    renderApp(fake);
    await typeEmail(user, 'not-an-email');
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter your email address');
    expect(screen.getByRole('textbox', { name: 'Email' })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: 'Email' })).toHaveAttribute('aria-invalid', 'true');
    expect(fake.api.requestCode).not.toHaveBeenCalled();
  });

  it('sends one request for a double tap', async () => {
    const fake = makeApi();
    let release: () => void = () => undefined;
    fake.api.requestCode.mockImplementation(() => new Promise<void>((resolve) => (release = resolve)));
    const user = userEvent.setup();
    renderApp(fake);
    await user.type(await screen.findByRole('textbox', { name: 'Email' }), 'a@example.com');
    const form = screen.getByRole('textbox', { name: 'Email' }).closest('form') as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await user.dblClick(screen.getByRole('button', { name: 'Send me a code' }));
    expect(fake.api.requestCode).toHaveBeenCalledTimes(1);
    await act(async () => release());
    expect(await screen.findByRole('textbox', { name: 'Code' })).toBeInTheDocument();
  });

  it('says the code was sent, not that it is being sent', async () => {
    const fake = makeApi();
    const user = userEvent.setup();
    renderApp(fake);
    await typeEmail(user, 'a@example.com');
    const field = await screen.findByRole('textbox', { name: 'Code' });
    expect(field.closest('form')).toHaveTextContent('Type the 6-digit code from the email we sent to a@example.com. It works for 10 minutes.');
  });

  it('sends a new code on request, once for a double tap, and goes back to the email', async () => {
    const fake = makeApi();
    const user = userEvent.setup();
    renderApp(fake);
    await typeEmail(user, 'a@example.com');
    await screen.findByRole('textbox', { name: 'Code' });

    let release: () => void = () => undefined;
    fake.api.requestCode.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    const resend = screen.getByRole('button', { name: 'Send a new code' });
    fireEvent.click(resend);
    fireEvent.click(resend);
    expect(fake.api.requestCode).toHaveBeenCalledTimes(2); // the first code and one new one
    await act(async () => release());
    expect(await screen.findByRole('status')).toHaveTextContent('A new code is on its way to a@example.com.');
    expect(screen.getByRole('textbox', { name: 'Code' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Use another email' }));
    expect(screen.getByRole('textbox', { name: 'Email' })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue('a@example.com');
  });

  it('says what to do for a wrong code, and when to try again after too many', async () => {
    const fake = makeApi();
    const user = userEvent.setup();
    renderApp(fake);
    await typeEmail(user, 'a@example.com');
    await enterCode(user, '000000');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not right');
    expect(screen.getByRole('textbox', { name: 'Code' })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: 'Code' })).toHaveAttribute('aria-invalid', 'true');

    fake.api.verifyCode.mockRejectedValueOnce(new ApiError(429, 'too-many', 600));
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/Try again in about 10 minutes/)).toBeInTheDocument();

    fake.api.requestCode.mockRejectedValueOnce(new ApiError(503, 'mail-failed'));
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByText(/email could not be sent/)).toBeInTheDocument();
  });

  it('says it when the email cannot be sent because there is no connection', async () => {
    const fake = makeApi();
    fake.api.requestCode.mockImplementation(offline);
    const user = userEvent.setup();
    renderApp(fake);
    await typeEmail(user, 'a@example.com');
    expect(await screen.findByRole('alert')).toHaveTextContent('You are offline');
    expect(screen.getByRole('textbox', { name: 'Email' })).toHaveFocus();
  });

  const CODES: Record<ApiErrorCode, true> = {
    offline: true,
    'bad-request': true,
    forbidden: true,
    'signed-out': true,
    'wrong-code': true,
    'code-expired': true,
    'too-many': true,
    'too-large': true,
    'mail-failed': true,
    'pealim-refused': true,
    'pealim-failed': true,
    'not-configured': true,
    'not-found': true,
    'server-error': true,
  };

  it.each(Object.keys(CODES) as ApiErrorCode[])('has a plain message that says what to do for %s', (code) => {
    for (const context of ['email', 'code', 'sync', 'delete'] as const) {
      const text = messageForCode(code, context, 3600);
      expect(text.length).toBeGreaterThan(20);
      expect(text).toMatch(/[.]$/);
      expect(text).toMatch(/\b(try|send|use|check|type|connect|sign|wait|shorten)\b/i);
    }
  });

  it('tells a blocked request to reload the page, in every context', () => {
    for (const context of ['email', 'code', 'sync', 'delete'] as const) {
      expect(messageForCode('forbidden', context)).toBe('Something blocked this request. Reload the page, then try again.');
    }
  });

  it('names the time for too-many in minutes, hours or a day', () => {
    expect(messageForCode('too-many', 'email', 45)).toContain('in about a minute');
    expect(messageForCode('too-many', 'email', 600)).toContain('in about 10 minutes');
    expect(messageForCode('too-many', 'email', 900)).toBe('Too many tries. Try again in about 15 minutes.');
    expect(messageForCode('too-many', 'email', 3600)).toBe('Too many tries. Try again in about 1 hour.');
    expect(messageForCode('too-many', 'email', 7200)).toContain('in about 2 hours');
    expect(messageForCode('too-many', 'email', 86_400)).toContain('tomorrow');
    expect(messageForCode('too-many', 'email')).toContain('in a little while');
  });
});

describe('words on a device nobody is signed in on', () => {
  it('says they are safe and saves one file per learner', async () => {
    const fake = makeApi();
    const { me } = await seedLinked(A, SEFER, 'book', false);
    const second = await addLearner('Dana');
    await addWord(second.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    const create = vi.fn(() => 'blob:copy');
    URL.createObjectURL = create;
    URL.revokeObjectURL = vi.fn();
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.download);
    });
    const user = userEvent.setup();
    renderApp(fake);

    expect(await screen.findByText(/Your words are safe on this device/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save a copy' }));
    expect(await screen.findByText('Saved 2 files, one for each learner.')).toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(2);
    expect(clicked.map((n) => n.replace(/\d{4}-\d{2}-\d{2}/, 'DATE')).sort()).toEqual(['shoresh-Dana-DATE.json', `shoresh-${me.name}-DATE.json`]);
  });

  it('offers no copy on a device with no words', async () => {
    renderApp(makeApi());
    await screen.findByRole('heading', { name: 'Sign in to Shoresh' });
    expect(screen.queryByRole('button', { name: 'Save a copy' })).not.toBeInTheDocument();
  });
});

describe('the first sync', () => {
  async function signInA() {
    const user = userEvent.setup();
    await typeEmail(user, 'a@example.com');
    await enterCode(user);
    return user;
  }

  it('says it is running, and a failure shows why with Try again and Save a copy, without mounting the app', async () => {
    const fake = makeApi();
    await addLearner('Me').then((me) => addWord(me.id, { hebrew: SEFER, english: 'book', partOfSpeech: 'noun', tags: [] }));
    const learnersBefore = await db.learners.count();
    fake.api.pull.mockImplementationOnce(() => Promise.reject(new ApiError(0, 'server-error')));
    renderApp(fake);
    await signInA();

    expect(await screen.findByRole('heading', { name: 'We could not finish getting your words' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong on the server');
    expect(screen.getByRole('heading', { name: 'We could not finish getting your words' })).toHaveFocus();
    expect(await screen.findByRole('button', { name: 'Save a copy' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in again' })).not.toBeInTheDocument();
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
    expect(await db.learners.count()).toBe(learnersBefore);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await appShown();
    expect(await loadLink()).toEqual({ accountId: A.accountId, email: A.email });
    expect(fake.server.pushed.some((c) => c.table === 'words')).toBe(true);
  });

  it('shows a progress line while it runs', async () => {
    const fake = makeApi();
    let release: () => void = () => undefined;
    fake.api.pull.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve({ changes: [], seq: 0 }))));
    renderApp(fake);
    await signInA();
    expect(await screen.findByRole('heading', { name: 'Getting your words ready' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Syncing your words with your account');
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
    await waitFor(() => expect(fake.api.pull).toHaveBeenCalled());
    await act(async () => release());
    await appShown();
  });

  it('runs an unfinished first sync again at the next start, and creates no learner meanwhile', async () => {
    const fake = makeApi();
    fake.api.pull.mockImplementation(() => Promise.reject(new ApiError(0, 'offline')));
    renderApp(fake);
    await signInA();
    await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByRole('alert')).toHaveTextContent('You are offline');
    expect(await db.learners.count()).toBe(0);
    cleanup();

    const again = makeApi();
    again.api.pull.mockImplementationOnce(() => Promise.reject(new ApiError(0, 'offline')));
    renderApp(again);
    await screen.findByRole('button', { name: 'Try again' });
    expect(await db.learners.count()).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await appShown();
    expect(await db.learners.count()).toBe(1);
  });

  it('recovers from a lost session with Sign in again, the same email and no other, also after a restart', async () => {
    const fake = makeApi();
    fake.server.rows = [learnerChange('l-dana', 'Dana'), wordChange('w1', 'l-dana', SEFER, 'book')];
    // The first page arrives and is applied; the second finds the session gone.
    fake.api.pull.mockImplementation(async (_id: string, _since: number, next?: string) =>
      next === undefined ? { changes: fake.server.rows, seq: 2, next: 'page-2' } : signedOut(),
    );
    renderApp(fake);
    await signInA();
    await screen.findByRole('button', { name: 'Sign in again' });
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(await db.words.count()).toBe(1); // rows were pulled
    expect(await loadLink()).toBeNull();
    cleanup();

    // After a restart the same screen comes back.
    const second = makeApi();
    second.server.rows = fake.server.rows;
    second.api.pull.mockImplementationOnce(signedOut);
    renderApp(second);
    const again = await screen.findByRole('button', { name: 'Sign in again' });
    expect(second.api.push).not.toHaveBeenCalled();

    second.api.requestCode.mockClear();
    const user = userEvent.setup();
    await user.click(again);
    const code = await screen.findByRole('textbox', { name: 'Code' });
    expect(code).toHaveFocus();
    expect(screen.queryByRole('textbox', { name: 'Email' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use another email' })).not.toBeInTheDocument();
    await waitFor(() => expect(second.api.requestCode).toHaveBeenCalledWith('a@example.com'));
    await enterCode(user);
    await appShown();
    expect(second.api.verifyCode).toHaveBeenCalledWith('a@example.com', CODE);
    expect(await loadLink()).toEqual({ accountId: A.accountId, email: A.email });
  });

  it('goes on with an account made again under the same email, and sends every word to it', async () => {
    const fake = makeApi();
    const me = await addLearner('Me');
    await addWord(me.id, { hebrew: SEFER, english: 'book', partOfSpeech: 'noun', tags: [] });
    fake.api.pull.mockImplementationOnce(signedOut);
    renderApp(fake);
    await signInA();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in again' }));
    fake.api.verifyCode.mockResolvedValueOnce({ ...infoFor('a@example.com'), accountId: 'acct-new' });
    await enterCode(user);
    await appShown();
    expect(fake.server.pushed.map((c) => c.table)).toContain('words');
    expect(fake.api.push.mock.calls.every(([id]) => id === 'acct-new' || id === A.accountId)).toBe(true);
    expect(await loadLink()).toEqual({ accountId: 'acct-new', email: A.email });
    expect((await loadAccount())?.accountId).toBe('acct-new');
    expect(await db.words.count()).toBe(1);
  });

  it('treats another email at the Sign in again step as another account and asks', async () => {
    const fake = makeApi();
    fake.api.pull.mockImplementationOnce(signedOut);
    renderApp(fake);
    await signInA();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in again' }));
    fake.api.verifyCode.mockResolvedValueOnce(infoFor('z@example.com'));
    fake.api.pull.mockClear();
    await enterCode(user);
    expect(await screen.findByRole('heading', { name: "This device has another account's words" })).toBeInTheDocument();
    expect(fake.api.pull).not.toHaveBeenCalled();
    expect(await loadAccount()).toEqual(A);
  });
});

describe('another account on a device with words', () => {
  async function signInAsB() {
    const user = userEvent.setup();
    await typeEmail(user, 'b@example.com');
    await enterCode(user);
    return user;
  }

  it('asks first, sends nothing before the choice, and keeps the words after Cancel', async () => {
    const fake = makeApi();
    await seedLinked(A);
    await db.settings.delete('account'); // nobody signed in
    renderApp(fake);
    const user = await signInAsB();

    expect(await screen.findByRole('heading', { name: "This device has another account's words" })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "This device has another account's words" })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Remove the words on this device and continue' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save a copy' })).toBeInTheDocument();
    expect(screen.queryByText(/never synced/)).not.toBeInTheDocument();
    expect(await loadAccount()).toBeNull(); // stored only after the choice
    expect(fake.api.push).not.toHaveBeenCalled();
    expect(fake.api.pull).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Sign in to Shoresh' })).toHaveFocus());
    expect(fake.api.signOut).toHaveBeenCalledTimes(1);
    expect(await db.words.count()).toBe(1);
    expect(await loadAccount()).toBeNull();
    expect(await loadLink()).toEqual({ accountId: A.accountId, email: A.email });
    expect(fake.api.push).not.toHaveBeenCalled();
    expect(fake.api.pull).not.toHaveBeenCalled();
  });

  it('sends nothing when the page is reloaded during the question', async () => {
    const fake = makeApi();
    await seedLinked(A);
    await db.settings.delete('account');
    renderApp(fake);
    await signInAsB();
    await screen.findByRole('heading', { name: "This device has another account's words" });
    cleanup();

    const again = makeApi();
    renderApp(again);
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    expect(await db.words.count()).toBe(1);
    expect(again.api.push).not.toHaveBeenCalled();
    expect(again.api.pull).not.toHaveBeenCalled();
  });

  it('removes the words and loads the new account after the choice', async () => {
    const fake = makeApi();
    fake.server.rows = [learnerChange('l-b', 'Bea'), wordChange('wb', 'l-b', MELEKH, 'king')];
    await seedLinked(A);
    await db.settings.delete('account');
    renderApp(fake);
    const user = await signInAsB();
    await screen.findByRole('button', { name: 'Remove the words on this device and continue' });
    await user.click(screen.getByRole('button', { name: 'Remove the words on this device and continue' }));
    await appShown();
    expect((await db.words.toArray()).map((w) => w.hebrew)).toEqual([MELEKH]);
    expect(fake.server.pushed).toEqual([]);
    expect(await loadAccount()).toEqual(B);
    expect(await loadLink()).toEqual({ accountId: B.accountId, email: B.email });
  });

  it('warns when changes were never synced', async () => {
    const fake = makeApi();
    await seedLinked(A);
    await addWord((await db.learners.toArray())[0]!.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    await db.settings.delete('account');
    renderApp(fake);
    await signInAsB();
    expect(await screen.findByRole('alert')).toHaveTextContent('were never synced');
  });
});

describe('a device signed in with words', () => {
  it('opens straight away and works with no network', async () => {
    const fake = makeApi();
    for (const name of ['push', 'pull', 'requestCode', 'verifyCode', 'signOut', 'me'] as const) fake.api[name].mockImplementation(offline);
    await seedLinked(A);
    renderApp(fake);
    expect(await screen.findByText('1 word')).toBeInTheDocument();
    await appShown();
    expect(screen.queryByRole('heading', { name: 'Sign in to Shoresh' })).not.toBeInTheDocument();
    expect(screen.queryByText('You are signed out')).not.toBeInTheDocument();
  });

  it('shows a notice when the session ended, keeps every screen usable and signs in again for the same email', async () => {
    const fake = makeApi();
    await seedLinked(A);
    fake.api.push.mockImplementationOnce(async () => ({ seq: 1, rejected: [{ table: 'words', id: 'x', reason: 'too-large' }] }));
    await db.outbox.put({ key: 'words:x', table: 'words', id: 'x', changedAt: LATER });
    fake.api.pull.mockImplementationOnce(signedOut);
    renderApp(fake, '/roots');
    const notice = await screen.findByRole('region', { name: 'You are signed out' });
    expect(notice).toHaveTextContent('1 change could not be saved to your account');
    expect(screen.getByRole('heading', { name: 'Roots' })).toBeInTheDocument();
    expect(await loadAccount()).toEqual(A); // data and account are kept

    const user = userEvent.setup();
    await user.click(screen.getByRole('link', { name: 'Words' }));
    expect(await screen.findByText('1 word')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'You are signed out' })).toBeInTheDocument();

    await user.click(within(screen.getByRole('region', { name: 'You are signed out' })).getByRole('button', { name: 'Sign in again' }));
    const code = await screen.findByRole('textbox', { name: 'Code' });
    expect(code).toHaveFocus();
    expect(fake.api.requestCode).toHaveBeenCalledWith('a@example.com');
    expect(screen.queryByRole('textbox', { name: 'Email' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use another email' })).not.toBeInTheDocument();
    await enterCode(user);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'You are signed out' })).not.toBeInTheDocument());
    expect(document.getElementById('main')).toHaveFocus();
    expect(await db.words.count()).toBe(1);
  });
});

describe('an account made again under the same email', () => {
  it('on an open, linked device: signs in again from the notice, keeps the screen and sends every word', async () => {
    const fake = makeApi();
    const { me } = await seedLinked(A);
    fake.api.pull.mockImplementationOnce(signedOut);
    renderApp(fake, '/roots');
    await screen.findByRole('region', { name: 'You are signed out' });
    await appShown();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Sign in again' }));
    fake.api.verifyCode.mockResolvedValueOnce({ ...infoFor('a@example.com'), accountId: 'acct-new' });
    await enterCode(user);

    await waitFor(() => expect(fake.server.pushed.map((c) => c.table)).toContain('words'));
    await waitFor(async () => expect((await loadLink())?.accountId).toBe('acct-new'));
    expect(screen.queryByRole('heading', { name: 'Getting your words ready' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Roots' })).toBeInTheDocument();
    expect((await db.learners.toArray()).map((l) => l.id)).toEqual([me.id]);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'You are signed out' })).not.toBeInTheDocument());
  });

  it('after a deletion on this device, signing in again with the same email sends the kept words', async () => {
    const fake = makeApi();
    await seedLinked(A);
    const user = userEvent.setup();
    renderApp(fake, '/settings');
    await screen.findByRole('heading', { name: 'Account' });
    await appShown();
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete my account' }));
    await screen.findByRole('heading', { name: 'Sign in to Shoresh' });
    expect(fake.server.pushed).toEqual([]);

    fake.api.verifyCode.mockImplementationOnce(async (email: string) => ({ ...infoFor(email), accountId: 'acct-new' }));
    await typeEmail(user, 'a@example.com');
    await enterCode(user);
    await appShown();
    expect(fake.server.pushed.map((c) => c.table)).toContain('words');
    expect(await loadLink()).toEqual({ accountId: 'acct-new', email: A.email });
  });
});

describe('the owner of an unfinished first sync', () => {
  const OWNER = { accountId: 'acct-new', email: 'a@example.com' };

  /** An open, linked device whose session ended; Sign in again starts a first sync that never finishes. */
  async function hangingFirstSync(fake: Fake) {
    await seedLinked(A);
    fake.api.pull.mockImplementationOnce(signedOut);
    renderApp(fake, '/settings');
    await screen.findByRole('region', { name: 'You are signed out' });
    await appShown();
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    fake.api.pull.mockImplementation(() => new Promise((resolve) => (release = () => resolve({ changes: [], seq: 0 }))));
    await user.click(screen.getByRole('button', { name: 'Sign in again' }));
    fake.api.verifyCode.mockResolvedValueOnce({ ...infoFor('a@example.com'), accountId: 'acct-new' });
    await enterCode(user);
    await waitFor(() => expect(fake.api.pull).toHaveBeenCalledTimes(2));
    return { user, release: () => release() };
  }

  async function signOutFromSettings(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Sign out?' })).getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('heading', { name: 'Sign in to Shoresh' });
  }

  it('is written before the first sync pulls anything, and asks before another email gets the rows', async () => {
    const fake = makeApi();
    const { user, release } = await hangingFirstSync(fake);
    expect((await db.settings.get('firstSyncOwner'))?.value).toEqual(OWNER);

    await signOutFromSettings(user);
    release();
    const pulls = fake.api.pull.mock.calls.length;
    await typeEmail(user, 'b@example.com');
    await enterCode(user);
    expect(await screen.findByRole('heading', { name: "This device has another account's words" })).toBeInTheDocument();
    expect(screen.getByText(/were being added to/)).toHaveTextContent('a@example.com');
    expect(screen.getByRole('button', { name: 'Save a copy' })).toBeInTheDocument();
    expect(fake.api.push).not.toHaveBeenCalled();
    expect(fake.api.pull.mock.calls.length).toBe(pulls);
    expect(await loadAccount()).toBeNull();
  });

  it('lets the same email, as an account made again, go on without a question', async () => {
    const fake = makeApi();
    const { user, release } = await hangingFirstSync(fake);
    await signOutFromSettings(user);
    release();
    fake.api.pull.mockImplementation(async () => ({ changes: [], seq: 0 }));
    fake.api.verifyCode.mockResolvedValueOnce({ ...infoFor('a@example.com'), accountId: 'acct-third' });
    await typeEmail(user, 'a@example.com');
    await enterCode(user);
    await appShown();
    expect(screen.queryByRole('heading', { name: "This device has another account's words" })).not.toBeInTheDocument();
    expect(fake.server.pushed.map((c) => c.table)).toContain('words');
    expect(await db.settings.get('firstSyncOwner')).toBeUndefined();
  });

  it('is read from the settings table at the time of the code, so a second tab counts', async () => {
    const fake = makeApi();
    const me = await addLearner('Me');
    await addWord(me.id, { hebrew: SEFER, english: 'book', partOfSpeech: 'noun', tags: [] });
    renderApp(fake);
    const user = userEvent.setup();
    await screen.findByRole('textbox', { name: 'Email' });
    // Another tab starts a first sync for a@ meanwhile.
    await db.settings.put({ key: 'firstSyncOwner', value: { accountId: A.accountId, email: A.email } });
    await typeEmail(user, 'b@example.com');
    await enterCode(user);
    expect(await screen.findByRole('heading', { name: "This device has another account's words" })).toBeInTheDocument();
    expect(fake.api.push).not.toHaveBeenCalled();
    expect(fake.api.pull).not.toHaveBeenCalled();
    expect(await loadAccount()).toBeNull();
  });

  it('does not stand in the way once the first sync has finished', async () => {
    const fake = makeApi();
    await seedLinked(A);
    await db.settings.put({ key: 'firstSyncOwner', value: { accountId: A.accountId, email: A.email } }); // stale: linked
    await db.settings.delete('account');
    await db.words.clear();
    await db.learners.clear();
    renderApp(fake);
    const user = userEvent.setup();
    await typeEmail(user, 'b@example.com');
    await enterCode(user);
    await appShown();
    expect(screen.queryByRole('heading', { name: "This device has another account's words" })).not.toBeInTheDocument();
  });

  it('is cleared by a finished deletion, so the kept words go to whoever signs in', async () => {
    const fake = makeApi();
    await seedLinked(A, SEFER, 'book', false);
    await db.settings.delete('linkedAccountId');
    await db.settings.put({ key: 'firstSyncOwner', value: { accountId: A.accountId, email: A.email } });
    await db.settings.put({ key: 'pendingDeletion', value: { accountId: A.accountId } });
    renderApp(fake);
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Sign in to Shoresh' });
    expect(await db.settings.get('firstSyncOwner')).toBeUndefined();
    await typeEmail(user, 'b@example.com');
    await enterCode(user);
    await appShown();
    expect(fake.server.pushed.map((c) => c.table)).toContain('words');
  });

  it('keeps words from before accounts for whoever signs in', async () => {
    const fake = makeApi();
    const me = await addLearner('Me');
    await addWord(me.id, { hebrew: SEFER, english: 'book', partOfSpeech: 'noun', tags: [] });
    renderApp(fake);
    const user = userEvent.setup();
    await typeEmail(user, 'b@example.com');
    await enterCode(user);
    await appShown();
    expect(fake.server.pushed.map((c) => c.table)).toContain('words');
  });
});

describe('finishing a deletion at the next start', () => {
  it('also clears the stored account when it is the deleted one', async () => {
    const fake = makeApi();
    await seedLinked(A);
    await db.settings.put({ key: 'pendingDeletion', value: { accountId: A.accountId } });
    renderApp(fake);
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    expect(await loadAccount()).toBeNull();
    expect(await db.settings.get('pendingDeletion')).toBeUndefined();
    cleanup();

    // The next start shows the sign-in screen, not the deleted account's app.
    renderApp(makeApi());
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
  });
});

describe('the signed-out notice', () => {
  async function waitForCard(fake: Fake) {
    let fail: () => void = () => undefined;
    fake.api.pull.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new ApiError(401, 'signed-out')))));
    return () => fail();
  }

  it('sits above the page, and after it while a review is in progress', async () => {
    const fake = makeApi();
    await seedLinked(A);
    const fail = await waitForCard(fake);
    renderApp(fake, '/review');
    const card = await screen.findByRole('article', { name: 'Flashcard' });
    await waitFor(() => expect(fake.api.pull).toHaveBeenCalled());
    await act(async () => fail());
    const notice = await screen.findByRole('region', { name: 'You are signed out' });
    expect(card.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice).toHaveTextContent('Your words stay on this device.');
    await appShown();
  });

  it('is one line and a button until it is opened, above a page with nothing in progress', async () => {
    const fake = makeApi();
    await seedLinked(A);
    const fail = await waitForCard(fake);
    renderApp(fake, '/roots');
    const heading = await screen.findByRole('heading', { name: 'Roots' });
    await waitFor(() => expect(fake.api.pull).toHaveBeenCalled());
    await act(async () => fail());
    const notice = await screen.findByRole('region', { name: 'You are signed out' });
    expect(heading.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(within(notice).getAllByRole('button')).toHaveLength(1);
    expect(within(notice).queryByRole('textbox')).not.toBeInTheDocument();
    await appShown();
  });
});

describe('the signed-out notice on the next screen', () => {
  function failNextPull(fake: Fake) {
    let fail: () => void = () => undefined;
    fake.api.pull.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new ApiError(401, 'signed-out')))));
    return () => fail();
  }

  const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

  it('moves above the page when the learner leaves a form for another screen', async () => {
    const fake = makeApi();
    await seedLinked(A);
    const fail = failNextPull(fake);
    renderApp(fake, '/words/new');
    const user = userEvent.setup();
    const english = await screen.findByRole('textbox', { name: 'English' });
    await user.type(english, 'water');
    await waitFor(() => expect(fake.api.pull).toHaveBeenCalled());
    await act(async () => fail());
    const notice = await screen.findByRole('region', { name: 'You are signed out' });
    expect(before(english, notice)).toBe(true); // after the form that is being filled in

    await user.click(screen.getByRole('link', { name: 'Words' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Leave' }));
    const heading = await screen.findByRole('heading', { name: 'Words' });
    expect(before(screen.getByRole('region', { name: 'You are signed out' }), heading)).toBe(true);
  });

  it('moves above the page when the learner leaves a review, and an opened code step stays open', async () => {
    const fake = makeApi();
    await seedLinked(A);
    const fail = failNextPull(fake);
    renderApp(fake, '/review');
    const card = await screen.findByRole('article', { name: 'Flashcard' });
    await waitFor(() => expect(fake.api.pull).toHaveBeenCalled());
    await act(async () => fail());
    const notice = await screen.findByRole('region', { name: 'You are signed out' });
    expect(before(card, notice)).toBe(true);

    const user = userEvent.setup();
    await user.click(within(notice).getByRole('button', { name: 'Sign in again' }));
    const code = await within(notice).findByRole('textbox', { name: 'Code' });
    await waitFor(() => expect(fake.api.requestCode).toHaveBeenCalledTimes(1));
    await user.type(code, '12');

    await user.click(screen.getByRole('link', { name: 'Words' }));
    const heading = await screen.findByRole('heading', { name: 'Words' });
    const moved = screen.getByRole('region', { name: 'You are signed out' });
    expect(before(moved, heading)).toBe(true);
    expect(within(moved).getByRole('textbox', { name: 'Code' })).toHaveValue('12');
    expect(fake.api.requestCode).toHaveBeenCalledTimes(1); // the same step, not a new one
  });

  it('stays where it is while the learner stays on one screen', async () => {
    const fake = makeApi();
    await seedLinked(A);
    const fail = failNextPull(fake);
    renderApp(fake, '/words/new');
    const user = userEvent.setup();
    const english = await screen.findByRole('textbox', { name: 'English' });
    await user.type(english, 'water');
    await waitFor(() => expect(fake.api.pull).toHaveBeenCalled());
    await act(async () => fail());
    const notice = await screen.findByRole('region', { name: 'You are signed out' });
    await user.clear(english); // the form is no longer busy, but the screen is the same
    await act(async () => {
      await db.learners.count();
    });
    expect(before(english, notice)).toBe(true);
    expect(screen.getByRole('region', { name: 'You are signed out' })).toBe(notice);
  });
});

describe('a background first sync that drops the learner in use', () => {
  it('tells the learner where they are now', async () => {
    const fake = makeApi();
    const empty = await addLearner('Me'); // no words: the first sync drops it
    const kid = await addLearner('Kid');
    await addWord(kid.id, { hebrew: SEFER, english: 'book', partOfSpeech: 'noun', tags: [] });
    await db.learners.update(empty.id, { createdAt: '2026-01-01T00:00:00.000Z' });
    await db.learners.update(kid.id, { createdAt: '2026-02-01T00:00:00.000Z' });
    await db.settings.put({ key: 'activeLearnerId', value: empty.id });
    await db.outbox.clear();
    await saveLink({ accountId: A.accountId, email: A.email, since: 0 });
    await saveSignedIn(A);
    fake.server.rows = [learnerChange('l-dana', 'Dana'), wordChange('wd', 'l-dana', MELEKH, 'king')];
    fake.api.pull.mockImplementationOnce(signedOut);
    renderApp(fake);
    const banner = await appShown();
    expect(within(banner).getByText('Me', { selector: 'bdi' })).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in again' }));
    fake.api.verifyCode.mockResolvedValueOnce({ ...infoFor('a@example.com'), accountId: 'acct-new' });
    await enterCode(user);
    await waitFor(() => expect(document.querySelector('.toast')).toHaveTextContent('Your words were added to your account. You are now in Kid.'));
    expect(within(banner).getByText('Kid', { selector: 'bdi' })).toBeInTheDocument();
  });
});

describe('Settings, Account', () => {
  async function openSettings(fake: Fake) {
    await seedLinked(A);
    const user = userEvent.setup();
    renderApp(fake, '/settings');
    await screen.findByRole('heading', { name: 'Account' });
    await appShown();
    return user;
  }

  it('is absent when accounts are off', async () => {
    await addLearner('Me');
    render(<App router="memory" initialPath="/settings" />);
    await screen.findByRole('heading', { name: 'Settings' });
    await appShown();
    expect(screen.queryByRole('heading', { name: 'Account' })).not.toBeInTheDocument();
  });

  it('shows the email and when it last synced, and Sync now syncs', async () => {
    const fake = makeApi();
    const user = await openSettings(fake);
    expect(screen.getByText('a@example.com', { selector: 'bdi' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/Last synced/));
    fake.api.pull.mockClear();
    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(fake.api.pull).toHaveBeenCalled());
  });

  /** Settings on a linked device whose session then ends: the Account region and the user. */
  async function endSession(fake: Fake) {
    const user = await openSettings(fake);
    const account = () => screen.getByRole('region', { name: 'Account' });
    await waitFor(() => expect(within(account()).getByRole('status')).toHaveTextContent(/Last synced/));
    fake.api.pull.mockImplementationOnce(signedOut);
    await user.click(within(account()).getByRole('button', { name: 'Sync now' }));
    await screen.findByRole('region', { name: 'You are signed out' });
    return { user, account };
  }

  it('stops saying signed in once the session has ended, and offers only what can work', async () => {
    const fake = makeApi();
    const { user, account } = await endSession(fake);
    const card = within(account());
    await waitFor(() => expect(card.queryByText(/Signed in as/)).not.toBeInTheDocument());
    expect(card.queryByText(/You are signed out/)).not.toBeInTheDocument();
    const text = card.getByText(/Your sign-in for/);
    expect(text).toHaveTextContent('Your sign-in for a@example.com has ended. Your words stay on this device.');
    expect(text.querySelector('bdi')).toHaveTextContent('a@example.com');
    expect(card.getByRole('status')).toHaveTextContent(/Last synced/);
    expect(card.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Delete my account' })).not.toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();

    // Sign out still works, and the words stay.
    await user.click(card.getByRole('button', { name: 'Sign out' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Sign out?' })).getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    expect(await loadAccount()).toBeNull();
    expect(await db.words.count()).toBe(1);
  });

  it('shows Signed in as and all three buttons again after signing in again, with no reload', async () => {
    const fake = makeApi();
    const { user, account } = await endSession(fake);
    await waitFor(() => expect(within(account()).queryByText(/Signed in as/)).not.toBeInTheDocument());
    await user.click(within(screen.getByRole('region', { name: 'You are signed out' })).getByRole('button', { name: 'Sign in again' }));
    await enterCode(user);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'You are signed out' })).not.toBeInTheDocument());
    const card = within(account());
    expect(await card.findByText(/Signed in as/)).toBeInTheDocument();
    for (const name of ['Sync now', 'Sign out', 'Delete my account']) expect(card.getByRole('button', { name })).toBeInTheDocument();
  });

  it('says the problem when syncing fails', async () => {
    const fake = makeApi();
    fake.api.pull.mockImplementation(offline);
    await openSettings(fake);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('You are offline'));
  });

  it('signs out only with a connection, says the words stay, warns about unsynced changes, and keeps the words', async () => {
    const fake = makeApi();
    const user = await openSettings(fake);
    await addWord((await db.learners.toArray())[0]!.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    fake.api.push.mockImplementation(offline); // keep the change unsynced
    fake.api.signOut.mockImplementationOnce(offline);
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign out?' });
    expect(dialog).toHaveTextContent('Your words stay on this device');
    await waitFor(() => expect(dialog).toHaveTextContent('Some changes are not synced yet'));
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('You need a connection to sign out');
    expect(scroll.mock.contexts).toContain(alert); // not left behind the bottom bar
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    expect(await loadAccount()).toEqual(A);

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Sign out?' })).getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Sign in to Shoresh' })).toHaveFocus());
    expect(await loadAccount()).toBeNull();
    expect(await db.words.count()).toBe(2);
    expect(await loadLink()).toEqual({ accountId: A.accountId, email: A.email });
  });

  it('deletes the account until the server says done, keeps the words, unlinks and shows the sign-in screen', async () => {
    const fake = makeApi();
    const user = await openSettings(fake);
    fake.api.deleteAccount.mockResolvedValueOnce({ done: false }).mockResolvedValueOnce({ done: false }).mockResolvedValue({ done: true });

    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete my account?' });
    expect(dialog).toHaveTextContent('the copy of your words kept on the server');
    expect(dialog).toHaveTextContent('The words on this device stay here');
    await user.click(within(dialog).getByRole('button', { name: 'Delete my account' }));

    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    expect(fake.api.deleteAccount).toHaveBeenCalledTimes(3);
    expect(fake.api.deleteAccount).toHaveBeenCalledWith(A.accountId);
    expect(screen.getByText(/Your account was deleted/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Sign in to Shoresh' })).toHaveFocus());
    expect(await db.words.count()).toBe(1);
    expect(await loadLink()).toBeNull();
    expect(await loadAccount()).toBeNull();
    expect(await db.settings.get('pendingDeletion')).toBeUndefined();
  });

  it('remembers an interrupted deletion and finishes it at the next start, before the sign-in screen', async () => {
    const fake = makeApi();
    const user = await openSettings(fake);
    fake.api.deleteAccount.mockImplementation(offline);
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete my account' }));

    expect(await screen.findByRole('heading', { name: 'We could not finish deleting your account' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('You are offline');
    expect(await screen.findByRole('button', { name: 'Save a copy' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sign in to Shoresh' })).not.toBeInTheDocument();
    expect(await db.settings.get('pendingDeletion')).toBeDefined();
    cleanup();

    // Still offline at the next start: the same screen, not the sign-in screen.
    renderApp(fake);
    expect(await screen.findByRole('heading', { name: 'We could not finish deleting your account' })).toBeInTheDocument();
    cleanup();

    // With a connection it finishes by itself.
    const online = makeApi();
    renderApp(online);
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    expect(online.api.deleteAccount).toHaveBeenCalledWith(A.accountId);
    expect(await db.settings.get('pendingDeletion')).toBeUndefined();
    expect(await loadLink()).toBeNull();
    expect(await db.words.count()).toBe(1);
  });

  it('counts a session that is no longer accepted as a finished deletion', async () => {
    await seedLinked(A, SEFER, 'book', false);
    await db.settings.put({ key: 'pendingDeletion', value: { accountId: A.accountId } });
    const fake = makeApi();
    fake.api.deleteAccount.mockImplementation(signedOut);
    renderApp(fake);
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    expect(await db.settings.get('pendingDeletion')).toBeUndefined();
    expect(await loadLink()).toBeNull();
  });

  it('lets Try again finish a deletion that failed', async () => {
    await seedLinked(A, SEFER, 'book', false);
    await db.settings.put({ key: 'pendingDeletion', value: { accountId: A.accountId } });
    const fake = makeApi();
    fake.api.deleteAccount.mockRejectedValueOnce(new ApiError(503, 'server-error'));
    renderApp(fake);
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
  });
});

describe('the welcome on the sign-in screen', () => {
  it('says what Shoresh is, what is kept and that the account can be deleted, and still signs in', async () => {
    const fake = makeApi();
    const user = userEvent.setup();
    renderApp(fake);

    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    expect(screen.getByText(/Shoresh helps you learn Hebrew words and remember them/)).toBeInTheDocument();
    const does = screen.getByRole('region', { name: 'What Shoresh does' });
    expect(within(does).getAllByRole('listitem')).toHaveLength(4);
    expect(screen.getByRole('region', { name: 'What the account is for' })).toHaveTextContent('stay the same on your phone and your computer');
    expect(screen.getByRole('region', { name: 'What the account is for' })).toHaveTextContent('You need an email address only: we email you a code, and there is no password.');
    const kept = screen.getByRole('region', { name: 'What we keep' });
    expect(kept).toHaveTextContent('your email address, your learner names, your words, your reviews and your stories');
    expect(kept).toHaveTextContent('scrambled form of your email address and of your network address');
    expect(kept).toHaveTextContent('delete your account in Settings');
    expect(kept).toHaveTextContent('Shoresh uses Microsoft Clarity to see how it is used');
    expect(kept).toHaveTextContent('All text on the screen is hidden');
    expect(within(kept).getByRole('link', { name: /Microsoft privacy statement/ })).toHaveAttribute('href', 'https://privacy.microsoft.com/privacystatement');

    // The email field comes before the long text.
    const field = screen.getByRole('textbox', { name: 'Email' });
    expect(field.compareDocumentPosition(does) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await typeEmail(user, 'a@example.com');
    expect(await screen.findByRole('textbox', { name: 'Code' })).toBeInTheDocument();
    // The code step does not repeat the welcome.
    expect(screen.queryByRole('region', { name: 'What we keep' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Shoresh helps you learn Hebrew words and remember them/)).not.toBeInTheDocument();
  });

  it('does not show the welcome on the Sign in again step', async () => {
    const fake = makeApi();
    await seedLinked(A, SEFER, 'book', false);
    await db.settings.put({ key: 'firstSyncOwner', value: { accountId: A.accountId, email: A.email } });
    await db.settings.delete('link');
    await saveSignedIn(A);
    fake.api.pull.mockImplementation(signedOut);
    renderApp(fake);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in again' }));
    await screen.findByRole('textbox', { name: 'Code' });
    expect(screen.queryByRole('region', { name: 'What we keep' })).not.toBeInTheDocument();
  });
});

describe('the guide after a first sign-in', () => {
  /** Lets the opener finish its reads and any navigation, so an absence is not checked too early. */
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });

  async function signInNew(fake: Fake, user: ReturnType<typeof userEvent.setup>) {
    renderApp(fake);
    await typeEmail(user, 'a@example.com');
    await enterCode(user);
  }

  it('opens once for a learner with no words, and remembers it on the device', async () => {
    const fake = makeApi();
    const user = userEvent.setup();
    await signInNew(fake, user);
    expect(await screen.findByRole('heading', { level: 1, name: 'Guide' })).toBeInTheDocument();
    expect(document.title).toBe('Guide · Shoresh');
    expect((await db.settings.get('guideSeen'))?.value).toBe(true);

    // Leaving it and coming back to Words does not open it again.
    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Words' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Words' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Open the guide' })).toHaveAttribute('href', '/guide');
  });

  it('does not open when the account brings words', async () => {
    const fake = makeApi();
    fake.server.rows = [learnerChange('l-dana', 'Dana'), wordChange('w1', 'l-dana', SEFER, 'book')];
    const user = userEvent.setup();
    await signInNew(fake, user);
    await appShown();
    await settle();
    await screen.findByRole('heading', { level: 1, name: 'Words' });
    expect(screen.queryByRole('heading', { level: 1, name: 'Guide' })).not.toBeInTheDocument();
    expect(await db.settings.get('guideSeen')).toBeUndefined();
  });

  it('does not open a second time on a device that has seen it', async () => {
    await db.settings.put({ key: 'guideSeen', value: true });
    const fake = makeApi();
    const user = userEvent.setup();
    await signInNew(fake, user);
    await appShown();
    await settle();
    expect(await screen.findByRole('heading', { level: 1, name: 'Words' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Guide' })).not.toBeInTheDocument();
  });

  it('never opens by itself on a device that was already signed in', async () => {
    const fake = makeApi();
    const me = await addLearner('Me');
    await db.outbox.clear();
    await saveLink({ accountId: A.accountId, email: A.email, since: 0 });
    await saveSignedIn(A);
    expect(me.name).toBe('Me');
    renderApp(fake);
    await appShown();
    await settle();
    expect(await screen.findByRole('heading', { level: 1, name: 'Words' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Guide' })).not.toBeInTheDocument();
  });
});

describe('an update waits for the sign-in code step', () => {
  async function settleBusy() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it('holds back whenIdle while the code step is open, and releases it when it is left', async () => {
    const fake = makeApi();
    const user = userEvent.setup();
    renderApp(fake);
    await screen.findByRole('heading', { name: 'Sign in to Shoresh' });
    const early = vi.fn();
    whenIdle(early);
    await settleBusy();
    expect(early).toHaveBeenCalledTimes(1); // the email step holds nothing

    await typeEmail(user, 'a@example.com');
    await screen.findByRole('textbox', { name: 'Code' });
    const idle = vi.fn();
    whenIdle(idle);
    await settleBusy();
    expect(idle).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Use another email' }));
    await screen.findByRole('textbox', { name: 'Email' });
    await settleBusy();
    expect(idle).toHaveBeenCalledTimes(1);
  });

  it('releases it after a successful sign-in', async () => {
    const fake = makeApi();
    const user = userEvent.setup();
    renderApp(fake);
    await typeEmail(user, 'a@example.com');
    await screen.findByRole('textbox', { name: 'Code' });
    const idle = vi.fn();
    whenIdle(idle);
    await settleBusy();
    expect(idle).not.toHaveBeenCalled();
    await enterCode(user);
    await appShown();
    await waitFor(() => expect(idle).toHaveBeenCalledTimes(1));
  });
});

describe('an update waits for the notice\'s code step', () => {
  async function settleBusy() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  /** A linked device on `path` whose session just ended. */
  async function signedOutOn(path: string) {
    const fake = makeApi();
    await seedLinked(A);
    let fail: () => void = () => undefined;
    fake.api.pull.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new ApiError(401, 'signed-out')))));
    const view = renderApp(fake, path);
    await waitFor(() => expect(fake.api.pull).toHaveBeenCalled());
    await act(async () => fail());
    const notice = await screen.findByRole('region', { name: 'You are signed out' });
    return { fake, view, notice };
  }

  it('holds whenIdle while the step is open, never moves on one screen, and releases it at sign-in', async () => {
    const { fake, notice } = await signedOutOn('/roots');
    const heading = await screen.findByRole('heading', { name: 'Roots' });
    const user = userEvent.setup();
    const early = vi.fn();
    whenIdle(early);
    await settleBusy();
    expect(early).toHaveBeenCalledTimes(1); // a closed notice holds nothing

    await user.click(within(notice).getByRole('button', { name: 'Sign in again' }));
    const code = await within(notice).findByRole('textbox', { name: 'Code' });
    await waitFor(() => expect(fake.api.requestCode).toHaveBeenCalledTimes(1));
    const idle = vi.fn();
    whenIdle(idle);
    await user.type(code, '12');
    await settleBusy();
    expect(idle).not.toHaveBeenCalled();
    // Still above the page: its own hold does not move it.
    const same = screen.getByRole('region', { name: 'You are signed out' });
    expect(same).toBe(notice);
    expect(heading.compareDocumentPosition(same) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();

    // A new screen places it by that screen alone: above it, with the digits kept.
    await user.click(screen.getByRole('link', { name: 'Words' }));
    const words = await screen.findByRole('heading', { level: 1, name: 'Words' });
    const moved = screen.getByRole('region', { name: 'You are signed out' });
    expect(words.compareDocumentPosition(moved) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(within(moved).getByRole('textbox', { name: 'Code' })).toHaveValue('12');
    expect(idle).not.toHaveBeenCalled();

    const field = within(moved).getByRole('textbox', { name: 'Code' });
    await user.clear(field);
    await user.type(field, CODE);
    await user.click(within(moved).getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'You are signed out' })).not.toBeInTheDocument());
    await waitFor(() => expect(idle).toHaveBeenCalledTimes(1));
  });

  it('releases the hold when the notice goes away with the code step open', async () => {
    const { view } = await signedOutOn('/roots');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Sign in again' }));
    await screen.findByRole('textbox', { name: 'Code' });
    const idle = vi.fn();
    whenIdle(idle);
    await settleBusy();
    expect(idle).not.toHaveBeenCalled();
    view.unmount();
    await settleBusy();
    expect(idle).toHaveBeenCalledTimes(1);
  });
});

describe('the update message', () => {
  const text = `Updated to version ${APP_VERSION} (${APP_BUILD})`;

  afterEach(() => window.sessionStorage.removeItem(UPDATED_KEY));

  it('shows once, with its build, on the sign-in screen, in the page\'s one toast region', async () => {
    window.sessionStorage.setItem(UPDATED_KEY, '1');
    const { container } = renderApp(makeApi());
    await screen.findByRole('heading', { name: 'Sign in to Shoresh' });
    expect(await screen.findAllByText(text)).toHaveLength(1);
    expect(container.querySelectorAll('.toast-region')).toHaveLength(1);
  });

  it('shows once, with its build, on a linked device', async () => {
    await seedLinked(A);
    window.sessionStorage.setItem(UPDATED_KEY, '1');
    const { container } = renderApp(makeApi());
    await appShown();
    expect(await screen.findAllByText(text)).toHaveLength(1);
    expect(container.querySelectorAll('.toast-region')).toHaveLength(1);
  });
});
