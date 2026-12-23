// The admin screens on a fake admin API: nothing touches the network. Pages are mounted in a plain
// MemoryRouter with a probe for the address and the history entry's state; the routes themselves
// (access, the chunk) are tested through <App>.

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { lazy } from 'react';
import { createMemoryRouter, Link, Outlet, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { ApiError, type ApiClient } from '../../data/apiClient';
import { addLearner, db } from '../../data/db';
import type { AdminAccount, AdminAccountDetail, AdminAccountList, AccountInfo } from '../../domain/api';
import { saveLink, saveSignedIn } from '../../state/account';
import { adminApi } from '../../data/adminApi';
import { AccountPage } from './AccountPage';
import { AdminPage } from './AdminPage';
import { ChunkGuard } from './AdminRoute';
import { EmailText } from './EmailText';
import { formatDay, formatMoment } from './accounts';

vi.mock('../../data/adminApi', () => ({
  adminApi: { access: vi.fn(), accounts: vi.fn(), account: vi.fn() },
}));

const api = vi.mocked(adminApi);

const GENERATED = '2026-12-20T12:00:00.000Z';
const DAY = 24 * 60 * 60 * 1000;
const ME: AccountInfo = { accountId: 'acct-owner', email: 'owner@example.com', sessionEndsAt: '2027-01-01T00:00:00.000Z' };

function acct(i: number, over: Partial<AdminAccount> = {}): AdminAccount {
  return {
    accountId: `id-${i}`,
    email: `person${String(i).padStart(3, '0')}@example.com`,
    joinedAt: new Date(Date.parse(GENERATED) - i * DAY).toISOString(),
    lastActiveOn: '2026-12-18',
    items: i,
    sessions: 1,
    deleting: false,
    ...over,
  };
}

function list(count: number, over: Partial<AdminAccountList> = {}, each: (i: number) => Partial<AdminAccount> = () => ({})): AdminAccountList {
  return { accounts: Array.from({ length: count }, (_, i) => acct(i, each(i))), generatedAt: GENERATED, truncated: false, ...over };
}

function detail(over: Partial<AdminAccountDetail> = {}): AdminAccountDetail {
  return {
    ...acct(3),
    counts: { learners: 2, words: 140, reviews: 900, stories: 4 },
    lastChangeAt: '2026-12-19T08:30:00.000Z',
    generatedAt: GENERATED,
    ...over,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const offline = () => new ApiError(0, 'offline');
const signedOut = () => new ApiError(401, 'signed-out');
const forbidden = () => new ApiError(403, 'forbidden');

beforeEach(async () => {
  api.access.mockReset();
  api.accounts.mockReset();
  api.account.mockReset();
  document.title = '';
  await db.delete();
  await db.open();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const NOT_FOUND = <p>Page not found (test)</p>;

function Probe() {
  const at = useLocation();
  return (
    <>
      <span data-testid="at">{`${at.pathname}${at.search}`}</span>
      <span data-testid="state">{JSON.stringify(at.state)}</span>
      <Link to="/admin/accounts/id-b">to b</Link>
      <Outlet />
    </>
  );
}

/** The router of the page last rendered, so a test can read how the last navigation was made. */
let router: ReturnType<typeof createMemoryRouter>;

function renderAdmin(path = '/admin') {
  const user = userEvent.setup();
  router = createMemoryRouter(
    [
      {
        element: <Probe />,
        children: [
          { path: '/admin', element: <AdminPage notFound={NOT_FOUND} /> },
          { path: '/admin/accounts/:id', element: <AccountPage notFound={NOT_FOUND} /> },
          { path: '*', element: <p>elsewhere</p> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return user;
}

const at = () => screen.getByTestId('at').textContent;
const stateOf = () => JSON.parse(screen.getByTestId('state').textContent || 'null') as Record<string, unknown> | null;

async function listShown(path = '/admin') {
  const user = renderAdmin(path);
  await screen.findByRole('table');
  return user;
}

function dataRows(): HTMLElement[] {
  return within(screen.getByRole('table')).getAllByRole('row').slice(1);
}

const emailsShown = () => dataRows().map((row) => within(row).getAllByRole('cell')[0]?.textContent?.replace('Being deleted', ''));

function totalOf(label: string): string {
  const dt = screen.getByText(label, { selector: 'dt' });
  return dt.nextElementSibling?.textContent ?? '';
}

/** Signed in, accounts on: the app runs as it does for a real account. */
async function appAs(path: string) {
  const me = await addLearner('Me');
  expect(me.name).toBe('Me');
  await db.outbox.clear();
  await saveLink({ accountId: ME.accountId, email: ME.email, since: 0 });
  await saveSignedIn(ME);
  const client = {
    requestCode: vi.fn(),
    verifyCode: vi.fn(),
    me: vi.fn(async () => ME),
    signOut: vi.fn(),
    push: vi.fn(async () => ({ seq: 0, rejected: [] })),
    pull: vi.fn(async () => ({ changes: [], seq: 0 })),
    deleteAccount: vi.fn(),
    lookUpPealim: vi.fn(),
  } as unknown as ApiClient;
  render(<App router="memory" account="required" api={client} initialPath={path} />);
}

/**
 * The header names the learner: the app's first load from the database has ended. Every test that
 * mounts <App> waits for this before it unmounts, because the load goes on after an unmount and
 * would fail when the next test deletes the database.
 */
async function appLoaded() {
  await within(await screen.findByRole('banner')).findByText('Me', { selector: 'bdi' });
}

// The first test of the file: a lazy page is loaded once, so only the first opening shows the status.
describe('the routes', () => {
  it('say "Loading…" while the page loads, then show it', async () => {
    api.accounts.mockResolvedValue(list(2));
    await appAs('/admin');
    expect(await screen.findByRole('status')).toHaveTextContent('Loading…');
    expect(await screen.findByRole('heading', { level: 1, name: 'Accounts' })).toBeInTheDocument();
    expect(document.title).toBe('Admin · Shoresh');
    await appLoaded();
  });

  it('show "Page not found" with that title when accounts are off, and never ask the API', async () => {
    for (const path of ['/admin', '/admin/accounts/id-1']) {
      const user = userEvent.setup();
      void user;
      const { unmount } = render(<App router="memory" account="off" initialPath={path} />);
      expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
      await waitFor(() => expect(document.title).toBe('Page not found · Shoresh'));
      await appLoaded();
      unmount();
    }
    expect(api.accounts).not.toHaveBeenCalled();
    expect(api.account).not.toHaveBeenCalled();
  });

  it('show the normal "Page not found" when the API answers forbidden', async () => {
    api.accounts.mockRejectedValue(forbidden());
    await appAs('/admin');
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByText('There is nothing at this address.')).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('Page not found · Shoresh'));
    expect(screen.queryByRole('heading', { name: 'Accounts' })).not.toBeInTheDocument();
    await appLoaded();
  });

  it('also for the account page', async () => {
    api.account.mockRejectedValue(forbidden());
    await appAs('/admin/accounts/id-1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('Page not found · Shoresh'));
    await appLoaded();
  });

  it('say "This page could not be loaded." with Reload when the chunk fails, and the rest of the app stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    const Broken = lazy(() => Promise.reject(new Error('chunk')));
    const user = userEvent.setup();
    render(
      <>
        <p>The rest of the app</p>
        <ChunkGuard title="Admin">
          <Broken />
        </ChunkGuard>
      </>,
    );
    expect(await screen.findByText('This page could not be loaded.')).toBeInTheDocument();
    expect(screen.getByText('The rest of the app')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('say "Loading…" while a chunk is pending', () => {
    const Pending = lazy(() => new Promise<never>(() => undefined));
    render(
      <ChunkGuard title="Account">
        <Pending />
      </ChunkGuard>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
  });
});

describe('the accounts page', () => {
  it('shows "Loading accounts…" as a status first', async () => {
    const pending = deferred<AdminAccountList>();
    api.accounts.mockReturnValue(pending.promise);
    renderAdmin();
    expect(await screen.findByRole('status')).toHaveTextContent('Loading accounts…');
    expect(screen.getByRole('heading', { level: 1, name: 'Accounts' })).toBeInTheDocument();
    pending.resolve(list(1));
    await screen.findByRole('table');
    expect(screen.queryByText('Loading accounts…')).not.toBeInTheDocument();
  });

  it('shows four totals, the time of the data and the columns', async () => {
    // 60 accounts: person i joined i days ago; i < 7 is new in 7 days, i < 30 in 30 days.
    api.accounts.mockResolvedValue(list(60, {}, (i) => (i === 5 ? { deleting: true } : {})));
    await listShown();
    expect(totalOf('Accounts')).toBe('59');
    expect(totalOf('New, last 7 days')).toBe('6');
    expect(totalOf('New, last 30 days')).toBe('29');
    expect(totalOf('Active, last 7 days')).toBe('59');
    expect(document.querySelector('time')?.parentElement).toHaveTextContent(`Updated ${formatMoment(GENERATED, 'datetime')}`);
    expect(screen.getByRole('table').querySelector('caption')).toHaveTextContent('Accounts');
    const headers = within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['Email', 'Joined', 'Last active', 'Synced items', 'Active sessions']);
  });

  it('lists 25 accounts a page, each email linking to its account', async () => {
    api.accounts.mockResolvedValue(list(60));
    await listShown();
    expect(dataRows()).toHaveLength(25);
    const first = within(dataRows()[0] as HTMLElement).getByRole('link', { name: 'person000@example.com' });
    expect(first).toHaveAttribute('href', '/admin/accounts/id-0');
  });

  it('marks accounts being deleted, and unknown values', async () => {
    api.accounts.mockResolvedValue(list(3, {}, (i) => (i === 1 ? { deleting: true, joinedAt: null, lastActiveOn: null } : {})));
    await listShown();
    const row = dataRows().find((r) => r.textContent?.includes('person001'));
    expect(within(row as HTMLElement).getByText('Being deleted')).toHaveClass('badge');
    expect(within(row as HTMLElement).getByText('Unknown')).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText('Not recorded yet')).toBeInTheDocument();
    expect(screen.getAllByText('Being deleted')).toHaveLength(1);
  });

  it('shows a UTC day as that same day, and the join time in the reader zone', async () => {
    const original = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      api.accounts.mockResolvedValue(list(1, {}, () => ({ joinedAt: '2026-12-20T00:30:00.000Z', lastActiveOn: '2026-12-20' })));
      await listShown();
      const cells = within(dataRows()[0] as HTMLElement).getAllByRole('cell');
      // The zone applies: the instant is still the 19th there.
      expect(cells[1]?.textContent).toBe(formatMoment('2026-12-20T00:30:00.000Z', 'date'));
      expect(cells[1]?.textContent).toContain('19');
      expect(cells[2]?.textContent).toBe(formatDay('2026-12-20'));
      expect(cells[2]?.textContent).toContain('20');
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });

  it('writes counts in the reader locale', async () => {
    api.accounts.mockResolvedValue(list(1, {}, () => ({ items: 12345, sessions: 2 })));
    await listShown();
    const cells = within(dataRows()[0] as HTMLElement).getAllByRole('cell');
    expect(cells[3]?.textContent).toBe(new Intl.NumberFormat().format(12345));
  });

  it('gives the result in one status line: "120 accounts", "1 account", "3 of 120 accounts"', async () => {
    api.accounts.mockResolvedValue(list(120));
    const user = await listShown();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('120 accounts');
    await user.type(screen.getByRole('searchbox', { name: 'Search by email' }), 'person11');
    // person110 to person119, and person011 does not start with it but contains "person11"? it does not.
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('10 of 120 accounts'));
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('names the accounts being deleted in the result line, but not while searching', async () => {
    api.accounts.mockResolvedValue(list(3, {}, (i) => (i === 1 ? { deleting: true } : {})));
    const user = await listShown();
    expect(screen.getByRole('status')).toHaveTextContent(/^3 accounts, 1 being deleted$/);
    await user.type(screen.getByRole('searchbox', { name: 'Search by email' }), 'person00');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^3 of 3 accounts$/));
  });

  it('says "1 account" for a single account', async () => {
    api.accounts.mockResolvedValue(list(1));
    await listShown();
    expect(screen.getByRole('status')).toHaveTextContent(/^1 account$/);
  });

  it('shows no pager for one page, and "Page 1 of 3" for 60', async () => {
    api.accounts.mockResolvedValue(list(25));
    await listShown();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    cleanup();
    api.accounts.mockResolvedValue(list(60));
    await listShown();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
  });
});

describe('search', () => {
  it('has a labelled search field with the right attributes', async () => {
    api.accounts.mockResolvedValue(list(3));
    await listShown();
    const field = screen.getByRole('searchbox', { name: 'Search by email' });
    expect(field).toHaveAttribute('type', 'search');
    expect(field).toHaveAttribute('name', 'search');
    expect(field).toHaveAttribute('autocomplete', 'off');
    expect(field).toHaveAttribute('spellcheck', 'false');
    expect(screen.getByText('Search by email', { selector: 'label' })).toBeVisible();
  });

  it('matches any part of the email, ignoring case and outer spaces; keeps the text out of the address; returns to page 1', async () => {
    api.accounts.mockResolvedValue(list(60));
    const user = await listShown('/admin?page=3&sort=oldest');
    expect(at()).toBe('/admin?page=3&sort=oldest');
    await user.type(screen.getByRole('searchbox', { name: 'Search by email' }), '  PERSON05 ');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('10 of 60 accounts'));
    expect(emailsShown()).toHaveLength(10);
    expect(at()).toBe('/admin?sort=oldest');
    expect(at()).not.toMatch(/person/i);
    expect(stateOf()).toStrictEqual({ adminQuery: '  PERSON05 ' });
  });

  it('is restored from the history entry after Back from an account', async () => {
    api.accounts.mockResolvedValue(list(60));
    api.account.mockResolvedValue(detail({ accountId: 'id-7', email: 'person007@example.com' }));
    const user = await listShown();
    await user.type(screen.getByRole('searchbox', { name: 'Search by email' }), 'person007');
    await waitFor(() => expect(emailsShown()).toEqual(['person007@example.com']));
    await user.click(screen.getByRole('link', { name: 'person007@example.com' }));
    await screen.findByRole('heading', { level: 1, name: 'person007@example.com' });
    await user.click(screen.getByRole('link', { name: 'Accounts' }));
    await screen.findByRole('table');
    expect(screen.getByRole('searchbox', { name: 'Search by email' })).toHaveValue('person007');
    expect(emailsShown()).toEqual(['person007@example.com']);
  });

  it('says "No account matches “x”." with a Clear search that moves focus to the field', async () => {
    api.accounts.mockResolvedValue(list(5));
    const user = await listShown();
    await user.type(screen.getByRole('searchbox', { name: 'Search by email' }), 'zzz');
    expect(await screen.findByText('No account matches “zzz”.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    await screen.findByRole('table');
    expect(screen.getByRole('searchbox', { name: 'Search by email' })).toHaveValue('');
    expect(screen.getByRole('searchbox', { name: 'Search by email' })).toHaveFocus();
    expect(stateOf()).toStrictEqual({ adminQuery: '' });
  });
});

describe('sort and page', () => {
  it('lists the six sort choices, Newest first by default', async () => {
    api.accounts.mockResolvedValue(list(3));
    await listShown();
    const select = screen.getByRole('combobox', { name: 'Sort by' });
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Newest first',
      'Oldest first',
      'Recently active',
      'Least recently active',
      'Most items',
      'Fewest items',
    ]);
    expect(select).toHaveValue('newest');
  });

  it('puts the choice in the address, leaves the default out, and replaces the history entry', async () => {
    api.accounts.mockResolvedValue(list(60));
    const user = await listShown('/admin?page=2');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Fewest items');
    await waitFor(() => expect(at()).toBe('/admin?sort=fewest'));
    expect(emailsShown()[0]).toBe('person000@example.com');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Newest first');
    await waitFor(() => expect(at()).toBe('/admin'));
  });

  it('replaces the history entry and keeps the scroll position for a change of sort, search and page', async () => {
    api.accounts.mockResolvedValue(list(60));
    const user = await listShown();
    const pushed = () => router.state.historyAction;
    expect(pushed()).toBe('POP');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Oldest first');
    await waitFor(() => expect(at()).toBe('/admin?sort=oldest'));
    expect(pushed()).toBe('REPLACE');
    expect(router.state.preventScrollReset).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Page 2 of 3');
    expect(pushed()).toBe('REPLACE');
    expect(router.state.preventScrollReset).toBe(true);
    await user.type(screen.getByRole('searchbox', { name: 'Search by email' }), 'p');
    await waitFor(() => expect(at()).toBe('/admin?sort=oldest'));
    expect(pushed()).toBe('REPLACE');
    expect(router.state.preventScrollReset).toBe(true);
  });

  it('sets aria-sort on the sorted column only', async () => {
    api.accounts.mockResolvedValue(list(3));
    const user = await listShown();
    const sortOf = () => within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.getAttribute('aria-sort'));
    expect(sortOf()).toEqual([null, 'descending', null, null, null]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Least recently active');
    await waitFor(() => expect(sortOf()).toEqual([null, null, 'ascending', null, null]));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Most items');
    await waitFor(() => expect(sortOf()).toEqual([null, null, null, 'descending', null]));
  });

  it('falls back on an unknown sort and clamps the page', async () => {
    api.accounts.mockResolvedValue(list(60));
    await listShown('/admin?sort=bogus&page=99');
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveValue('newest');
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument();
    expect(dataRows()).toHaveLength(10);
  });

  it('moves between pages with Previous and Next, keeping focus on the button when it stops working', async () => {
    api.accounts.mockResolvedValue(list(60));
    const user = await listShown();
    const previous = screen.getByRole('button', { name: 'Previous' });
    const next = screen.getByRole('button', { name: 'Next' });
    expect(previous).toHaveAttribute('aria-disabled', 'true');
    expect(previous).not.toBeDisabled();
    await user.click(previous);
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();

    await user.click(next);
    await screen.findByText('Page 2 of 3');
    expect(at()).toBe('/admin?page=2');
    expect(emailsShown()[0]).toBe('person025@example.com');
    await user.click(next);
    await screen.findByText('Page 3 of 3');
    expect(at()).toBe('/admin?page=3');
    expect(next).toHaveAttribute('aria-disabled', 'true');
    expect(next).not.toBeDisabled();
    expect(next).toHaveFocus();
    await user.click(next);
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument();
    await user.click(previous);
    await screen.findByText('Page 2 of 3');
    await user.click(previous);
    await screen.findByText('Page 1 of 3');
    expect(at()).toBe('/admin');
    expect(previous).toHaveFocus();
  });
});

describe('refresh', () => {
  it('keeps the old list, ignores a second press and keeps focus on the button', async () => {
    api.accounts.mockResolvedValueOnce(list(3));
    const user = await listShown();
    const again = deferred<AdminAccountList>();
    api.accounts.mockReturnValueOnce(again.promise);
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    await user.click(refresh);
    await waitFor(() => expect(refresh).toHaveAttribute('aria-disabled', 'true'));
    expect(refresh).not.toBeDisabled();
    expect(refresh).toHaveFocus();
    await user.click(refresh);
    expect(api.accounts).toHaveBeenCalledTimes(2);
    expect(dataRows()).toHaveLength(3);
    again.resolve(list(4));
    await waitFor(() => expect(dataRows()).toHaveLength(4));
    expect(refresh).toHaveAttribute('aria-disabled', 'false');
    expect(refresh).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBe(refresh);
  });

  it('keeps the list when a refresh fails, with an alert and Try again', async () => {
    api.accounts.mockResolvedValueOnce(list(3));
    const user = await listShown();
    api.accounts.mockRejectedValueOnce(offline());
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You are offline. Connect to the internet, then try again.');
    expect(dataRows()).toHaveLength(3);
    api.accounts.mockResolvedValueOnce(list(5));
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(dataRows()).toHaveLength(5));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('states and errors', () => {
  it('shows the empty state when there are no accounts', async () => {
    api.accounts.mockResolvedValue(list(0));
    renderAdmin();
    expect(await screen.findByText('No accounts yet.')).toBeInTheDocument();
    expect(screen.getByText('No accounts yet.').closest('.empty-state')).not.toBeNull();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('says in a notice that not every account is counted or listed when truncated', async () => {
    api.accounts.mockResolvedValue(list(3, { truncated: true }));
    await listShown();
    expect(screen.getByText(/Not every account is counted or listed/)).toHaveClass('notice');
  });

  it('shows no such notice otherwise', async () => {
    api.accounts.mockResolvedValue(list(3));
    await listShown();
    expect(document.querySelector('.notice')).toBeNull();
  });

  it.each([
    ['offline', offline(), 'You are offline. Connect to the internet, then try again.'],
    ['signed out', signedOut(), 'Your sign-in has ended. Sign in again to see this page.'],
    ['any other error', new ApiError(500, 'server-error'), 'The accounts could not be loaded.'],
    ['a non-API error', new Error('boom'), 'The accounts could not be loaded.'],
  ])('shows an alert for %s, and Try again loads again', async (_name, error, text) => {
    api.accounts.mockRejectedValueOnce(error);
    const user = renderAdmin();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    api.accounts.mockResolvedValueOnce(list(2));
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    await screen.findByRole('table');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('moves focus to the heading when Try again is pressed on the first load', async () => {
    api.accounts.mockRejectedValueOnce(offline());
    const user = renderAdmin();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    api.accounts.mockResolvedValueOnce(list(2));
    await user.click(retry);
    await screen.findByRole('table');
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Accounts' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Accounts' })).toHaveAttribute('tabindex', '-1');
  });

  it('moves focus to the heading when Try again is pressed after a failed refresh', async () => {
    api.accounts.mockResolvedValueOnce(list(3));
    const user = await listShown();
    api.accounts.mockRejectedValueOnce(offline());
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    const retry = await screen.findByRole('button', { name: 'Try again' });
    api.accounts.mockResolvedValueOnce(list(5));
    await user.click(retry);
    await waitFor(() => expect(dataRows()).toHaveLength(5));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Accounts' }));
  });

  it('gives a link that reloads the page when the sign-in has ended, and only then', async () => {
    api.accounts.mockRejectedValueOnce(signedOut());
    renderAdmin();
    const link = await screen.findByRole('link', { name: 'Sign in again' });
    expect(link).toHaveAttribute('href', `${window.location.pathname}${window.location.search}`);
    cleanup();
    api.accounts.mockRejectedValueOnce(offline());
    renderAdmin();
    await screen.findByRole('alert');
    expect(screen.queryByRole('link', { name: 'Sign in again' })).not.toBeInTheDocument();
  });
});

describe('an account', () => {
  it('shows the email as the heading and every fact, never words or stories', async () => {
    api.account.mockResolvedValue(detail());
    renderAdmin('/admin/accounts/id-3');
    expect(await screen.findByRole('heading', { level: 1, name: 'person003@example.com' })).toBeInTheDocument();
    expect(api.account).toHaveBeenCalledWith('id-3');
    const facts = Array.from(document.querySelectorAll('dl dt')).map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(facts).toEqual([
      ['Joined', formatMoment(detail().joinedAt, 'date')],
      ['Last active', formatDay('2026-12-18')],
      ['Last change synced', formatMoment('2026-12-19T08:30:00.000Z', 'datetime')],
      ['Active sessions', '1'],
      ['Synced items', '3'],
      ['Learners', '2'],
      ['Words', '140'],
      ['Reviews', '900'],
      ['Stories', '4'],
    ]);
    expect(screen.getByText('The admin page does not show words or stories.')).toBeInTheDocument();
    const id = screen.getByText('id-3');
    expect(id.tagName).toBe('SMALL');
    expect(id).toHaveAttribute('translate', 'no');
    expect(document.title).toBe('Account · Shoresh');
  });

  it('shows "Not recorded yet", "Unknown" and a deleting badge', async () => {
    api.account.mockResolvedValue(detail({ joinedAt: null, lastActiveOn: null, lastChangeAt: null, deleting: true }));
    renderAdmin('/admin/accounts/id-3');
    await screen.findByRole('heading', { level: 1, name: 'person003@example.com' });
    expect(screen.getByText('Not recorded yet')).toBeInTheDocument();
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(screen.getByText('Being deleted')).toHaveClass('badge');
  });

  it('first says "Loading account…" as a status', async () => {
    api.account.mockReturnValue(new Promise(() => undefined));
    renderAdmin('/admin/accounts/id-3');
    expect(await screen.findByRole('status')).toHaveTextContent('Loading account…');
    expect(screen.getByRole('heading', { level: 1, name: 'Account' })).toBeInTheDocument();
  });

  it('goes back in history when the visit came from the list, keeping its search, sort and page', async () => {
    api.accounts.mockResolvedValue(list(60));
    api.account.mockResolvedValue(detail({ accountId: 'id-30', email: 'person030@example.com' }));
    const user = await listShown('/admin?sort=oldest&page=2');
    const target = emailsShown()[0] as string;
    await user.click(screen.getByRole('link', { name: target }));
    await screen.findByRole('heading', { level: 1, name: 'person030@example.com' });
    expect(stateOf()).toStrictEqual({ fromAdmin: true });
    await user.click(screen.getByRole('link', { name: 'Accounts' }));
    await screen.findByRole('table');
    expect(at()).toBe('/admin?sort=oldest&page=2');
  });

  it('goes to /admin when opened any other way', async () => {
    api.account.mockResolvedValue(detail());
    api.accounts.mockResolvedValue(list(2));
    const user = renderAdmin('/admin/accounts/id-3');
    await screen.findByRole('heading', { level: 1, name: 'person003@example.com' });
    const back = screen.getByRole('link', { name: 'Accounts' });
    expect(back).toHaveClass('back-link');
    expect(back).toHaveAttribute('href', '/admin');
    await user.click(back);
    await screen.findByRole('table');
    expect(at()).toBe('/admin');
  });

  it('says "This account no longer exists." with a link to the list', async () => {
    api.account.mockRejectedValue(new ApiError(404, 'not-found'));
    renderAdmin('/admin/accounts/id-9');
    expect(await screen.findByText('This account no longer exists.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to accounts' })).toHaveAttribute('href', '/admin');
  });

  it.each([
    ['offline', offline(), 'You are offline. Connect to the internet, then try again.'],
    ['signed out', signedOut(), 'Your sign-in has ended. Sign in again to see this page.'],
    ['another error', new ApiError(500, 'server-error'), 'The account could not be loaded.'],
  ])('shows an alert for %s, and Try again loads again', async (_name, error, text) => {
    api.account.mockRejectedValueOnce(error);
    const user = renderAdmin('/admin/accounts/id-3');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    api.account.mockResolvedValueOnce(detail());
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { level: 1, name: 'person003@example.com' });
  });

  it('moves focus to the heading when Try again is pressed', async () => {
    api.account.mockRejectedValueOnce(offline());
    const user = renderAdmin('/admin/accounts/id-3');
    const retry = await screen.findByRole('button', { name: 'Try again' });
    api.account.mockResolvedValueOnce(detail());
    await user.click(retry);
    const heading = await screen.findByRole('heading', { level: 1, name: 'person003@example.com' });
    expect(document.activeElement).toBe(heading);
  });

  it('never shows an answer for an earlier account on a later one', async () => {
    const first = deferred<AdminAccountDetail>();
    const second = deferred<AdminAccountDetail>();
    api.account.mockImplementation((id: string) => (id === 'id-a' ? first.promise : second.promise));
    const user = renderAdmin('/admin/accounts/id-a');
    await waitFor(() => expect(api.account).toHaveBeenCalledWith('id-a'));
    await user.click(screen.getByRole('link', { name: 'to b' }));
    await waitFor(() => expect(api.account).toHaveBeenCalledWith('id-b'));
    second.resolve(detail({ accountId: 'id-b', email: 'bee@example.com' }));
    await screen.findByRole('heading', { level: 1, name: 'bee@example.com' });
    first.resolve(detail({ accountId: 'id-a', email: 'ay@example.com' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('ay@example.com')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('bee@example.com');
  });
});

describe('privacy of the page', () => {
  it('puts no email in the title, the address or any attribute', async () => {
    api.accounts.mockResolvedValue(list(30));
    const user = await listShown();
    await user.type(screen.getByRole('searchbox', { name: 'Search by email' }), 'person01');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('of 30'));
    const found: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      for (const attr of Array.from(el.attributes)) {
        if (/@|example\.com/i.test(attr.value) && !(el.tagName === 'INPUT' && attr.name === 'value')) found.push(`${el.tagName} ${attr.name}`);
      }
    }
    expect(found).toStrictEqual([]);
    expect(document.title).not.toMatch(/@|example/);
    expect(at()).not.toMatch(/@|example/);
    expect(screen.getByRole('searchbox', { name: 'Search by email' })).not.toHaveAttribute('title');
  });

  it('puts no email in the attributes of an account page', async () => {
    api.account.mockResolvedValue(detail());
    renderAdmin('/admin/accounts/id-3');
    await screen.findByRole('heading', { level: 1, name: 'person003@example.com' });
    const found = Array.from(document.body.querySelectorAll('*')).flatMap((el) =>
      Array.from(el.attributes).filter((a) => /@|example\.com/i.test(a.value)).map((a) => `${el.tagName} ${a.name}`),
    );
    expect(found).toStrictEqual([]);
    expect(document.title).toBe('Account · Shoresh');
  });
});

describe('where an email address may break', () => {
  const EMAIL = 'first.last-name_x@mail.example.com';
  const PARTS = 'first.<wbr>last-<wbr>name_<wbr>x@<wbr>mail.<wbr>example.<wbr>com';

  it('breaks after "@", ".", "-" and "_" in the list, and the link keeps the exact address', async () => {
    api.accounts.mockResolvedValue(list(1, {}, () => ({ email: EMAIL })));
    await listShown();
    const link = screen.getByRole('link', { name: EMAIL });
    expect(link.textContent).toBe(EMAIL);
    expect(link.firstElementChild?.innerHTML).toBe(PARTS);
    // One element in the flex link, so the parts stay one run of text.
    expect(link.childNodes).toHaveLength(1);
  });

  it('breaks the same way in the account page heading, which keeps the exact address', async () => {
    api.account.mockResolvedValue(detail({ email: EMAIL }));
    renderAdmin('/admin/accounts/id-3');
    const heading = await screen.findByRole('heading', { level: 1, name: EMAIL });
    expect(heading.textContent).toBe(EMAIL);
    expect(heading.firstElementChild?.innerHTML).toBe(PARTS);
  });

  it('adds no break after a mark that nothing follows', () => {
    const { container } = render(<EmailText email="a-b." />);
    expect(container.firstElementChild?.innerHTML).toBe('a-<wbr>b.');
  });
});
