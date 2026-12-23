// The Admin card in Settings: it shows only after the API says "admin", and asks only for a signed-in account.

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import type { ApiClient } from '../../data/apiClient';
import { ApiError } from '../../data/apiClient';
import { addLearner, db } from '../../data/db';
import { adminApi } from '../../data/adminApi';
import type { AccountInfo } from '../../domain/api';
import { saveLink, saveSignedIn } from '../../state/account';

vi.mock('../../data/adminApi', () => ({
  adminApi: { access: vi.fn(), accounts: vi.fn(), account: vi.fn() },
}));

const access = vi.mocked(adminApi.access);
const ME: AccountInfo = { accountId: 'acct-owner', email: 'owner@example.com', sessionEndsAt: '2027-01-01T00:00:00.000Z' };

beforeEach(async () => {
  access.mockReset();
  await db.delete();
  await db.open();
});

afterEach(() => {
  cleanup();
});

async function settingsAs(account: 'required' | 'off') {
  if (account === 'required') {
    await addLearner('Me');
    await db.outbox.clear();
    await saveLink({ accountId: ME.accountId, email: ME.email, since: 0 });
    await saveSignedIn(ME);
  }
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
  render(<App router="memory" account={account} api={client} initialPath="/settings" />);
  await screen.findByRole('heading', { level: 1, name: 'Settings' });
  // The last card of the page has drawn, so the Admin card (if any) has had its chance to appear.
  await screen.findByRole('heading', { level: 2, name: 'About' });
  // The header names the learner: the app's first load from the database has ended. It goes on after
  // an unmount, and would fail when the next test deletes the database.
  await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
}

const card = () => screen.queryByRole('heading', { level: 2, name: 'Admin' });

describe('the Admin card', () => {
  it('shows after an admin answer: a line of text and a plain link to /admin, right after the Account card', async () => {
    access.mockResolvedValue({ admin: true });
    await settingsAs('required');
    const heading = await screen.findByRole('heading', { level: 2, name: 'Admin' });
    const section = heading.closest('section') as HTMLElement;
    expect(section).toHaveClass('card');
    expect(within(section).getAllByRole('paragraph')).toHaveLength(1);
    const link = within(section).getByRole('link', { name: 'See accounts' });
    expect(link).toHaveAttribute('href', '/admin');
    expect(link).toHaveClass('button');
    // A full page load: the link is not one of the router's links.
    expect(link).not.toHaveAttribute('data-discover');
    const account = screen.getByRole('heading', { level: 2, name: 'Account' }).closest('section');
    expect(account?.nextElementSibling).toBe(section);
    expect(access).toHaveBeenCalledTimes(1);
  });

  it('shows nothing for a non-admin', async () => {
    access.mockResolvedValue({ admin: false });
    await settingsAs('required');
    await waitFor(() => expect(access).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(card()).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See accounts' })).not.toBeInTheDocument();
  });

  it.each([
    ['an offline error', new ApiError(0, 'offline')],
    ['forbidden', new ApiError(403, 'forbidden')],
    ['a server error', new ApiError(500, 'server-error')],
    ['a non-API error', new Error('boom')],
  ])('shows nothing on %s', async (_name, error) => {
    access.mockRejectedValue(error);
    await settingsAs('required');
    await waitFor(() => expect(access).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(card()).not.toBeInTheDocument();
  });

  it('shows nothing while the answer is pending', async () => {
    access.mockReturnValue(new Promise(() => undefined));
    await settingsAs('required');
    await waitFor(() => expect(access).toHaveBeenCalled());
    expect(card()).not.toBeInTheDocument();
  });

  it('shows nothing for a truthy answer that is not exactly true', async () => {
    access.mockResolvedValue({ admin: 'yes' } as unknown as { admin: boolean });
    await settingsAs('required');
    await waitFor(() => expect(access).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(card()).not.toBeInTheDocument();
  });

  it('does not ask, and shows nothing, when accounts are off', async () => {
    access.mockResolvedValue({ admin: true });
    await settingsAs('off');
    await new Promise((r) => setTimeout(r, 20));
    expect(access).not.toHaveBeenCalled();
    expect(card()).not.toBeInTheDocument();
  });
});
