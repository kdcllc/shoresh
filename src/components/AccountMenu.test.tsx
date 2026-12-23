// The header's learner pill and its panel, on the real <App> against the fake server (the real
// API handlers in memory; nothing touches the network).

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeServer, type FakeDevice } from '../../tests/helpers/fakeServer';
import { learnerPill, openAccountMenu } from '../../tests/helpers/accountMenu';
import { App } from '../App';
import { addLearner, db, ensureDefaultLearner, setSetting } from '../data/db';
import { GUIDE_SEEN_KEY } from '../features/welcome/GuidePage';
import { loadAccount } from '../state/account';

const EMAIL = 'learner@example.com';
const OFFLINE = 'You need a connection to sign out. Connect, then try again.';
const WARNING = 'Signing out discards anything on this screen that is not finished or not saved.';

let server: FakeServer;

beforeEach(async () => {
  await db.delete();
  await db.open();
  server = new FakeServer();
  server.clock.install();
});

afterEach(() => {
  cleanup();
  server.clock.uninstall();
  expect(server.errors).toEqual([]);
});

/** The app with accounts, signed in through the screens. */
async function signedIn(path = '/'): Promise<{ user: UserEvent; device: FakeDevice }> {
  const device = server.device('phone');
  // Seen already: a first sign-in would move to the guide, and a page change closes the panel.
  await setSetting(GUIDE_SEEN_KEY, true);
  const user = userEvent.setup();
  render(<App router="memory" account="required" api={device.api} initialPath={path} />);
  await user.type(await screen.findByRole('textbox', { name: 'Email' }), EMAIL);
  await user.click(screen.getByRole('button', { name: 'Send me a code' }));
  await user.type(await screen.findByRole('textbox', { name: 'Code' }), server.codeFor(EMAIL));
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await within(await screen.findByRole('banner')).findByText('Me', { selector: 'bdi' });
  return { user, device };
}

/** The app without accounts. */
async function withoutAccounts(path = '/'): Promise<UserEvent> {
  const user = userEvent.setup();
  render(<App router="memory" initialPath={path} />);
  await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
  return user;
}

const panel = (): HTMLElement | null => document.querySelector('.account-panel');
const signOutButton = (): HTMLElement => within(panel() as HTMLElement).getByRole('button', { name: 'Sign out' });
const confirmation = () => screen.findByRole('dialog', { name: 'Sign out?' });

async function confirmSignOut(user: UserEvent): Promise<void> {
  await user.click(signOutButton());
  await user.click(within(await confirmation()).getByRole('button', { name: 'Sign out' }));
}

describe('the header account panel', () => {
  it('is a button named after the learner that opens and closes the panel under it', async () => {
    const user = await withoutAccounts();
    const pill = learnerPill();
    expect(pill).toHaveAccessibleName('Me, account and learner');
    expect(pill).toHaveAttribute('aria-expanded', 'false');
    expect(pill).not.toHaveAttribute('aria-controls');
    expect(panel()).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Switch learner' })).not.toBeInTheDocument();

    await user.click(pill);
    expect(pill).toHaveAttribute('aria-expanded', 'true');
    expect(pill).toHaveAttribute('aria-controls', panel()!.id);
    expect(pill.nextElementSibling).toBe(panel());
    expect(screen.getByRole('banner')).toContainElement(panel());
    expect(pill).toHaveFocus();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    await user.click(pill);
    expect(pill).toHaveAttribute('aria-expanded', 'false');
    expect(panel()).toBeNull();
  });

  it('shows "…" and is disabled while no learner is loaded', async () => {
    render(<App router="memory" />);
    expect(learnerPill()).toBeDisabled();
    expect(within(learnerPill()).getByText('…', { selector: 'bdi' })).toBeInTheDocument();
    await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
    expect(learnerPill()).toBeEnabled();
  });

  it('shows the email used to sign in, as text only', async () => {
    const { user } = await signedIn();
    await openAccountMenu(user);
    const email = panel()!.querySelector('bdi')!;
    expect(email.textContent).toBe(EMAIL);
    expect(email.parentElement).toHaveTextContent(`Signed in as ${EMAIL}`);
    for (const element of document.querySelectorAll('*')) {
      for (const attribute of element.attributes) expect(attribute.value).not.toContain(EMAIL);
    }
  });

  it('lets the email break only after its marks', async () => {
    const { user } = await signedIn();
    await openAccountMenu(user);
    const email = panel()!.querySelector('bdi')!;
    expect(email.textContent).toBe(EMAIL);
    expect(email.firstElementChild!.innerHTML).toBe('learner@<wbr>example.<wbr>com');
  });

  it('says the sign-in has ended, with the email', async () => {
    const { user, device } = await signedIn('/settings');
    await screen.findByRole('heading', { name: 'Account' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sync now' })).toBeInTheDocument());
    device.jar.clear();
    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    await screen.findByRole('region', { name: 'You are signed out' });
    await openAccountMenu(user);
    expect(panel()!.querySelector('bdi')!.parentElement).toHaveTextContent(
      `Your sign-in has ended for ${EMAIL}`,
    );
    expect(panel()).not.toHaveTextContent('Signed in as');
  });

  it('shows the select with one learner, and stays open after a switch between two', async () => {
    const user = await withoutAccounts();
    const select = await openAccountMenu(user);
    expect(within(panel()!).getByText('Learner')).toBeVisible();
    expect(within(select).getAllByRole('option')).toHaveLength(1);
    cleanup();

    const me = await ensureDefaultLearner();
    const dana = await addLearner('Dana');
    await setSetting('activeLearnerId', me.id);
    const again = await withoutAccounts();
    const two = await openAccountMenu(again);
    expect(within(two).getAllByRole('option')).toHaveLength(2);
    await again.selectOptions(two, dana.id);
    await within(screen.getByRole('banner')).findByText('Dana', { selector: 'bdi' });
    expect(panel()).not.toBeNull();
  });

  it('holds only the learner choice without accounts', async () => {
    const user = await withoutAccounts();
    await openAccountMenu(user);
    expect(panel()!.children).toHaveLength(1);
    expect(within(panel()!).queryByRole('button')).not.toBeInTheDocument();
    expect(panel()).not.toHaveTextContent('Signed in as');
  });

  it('signs out after the confirmation and ends on the sign-in screen', async () => {
    const { user } = await signedIn();
    await openAccountMenu(user);
    await user.click(signOutButton());
    const dialog = await confirmation();
    expect(dialog).toHaveTextContent('Your words stay on this device. Signing out needs a connection.');
    expect(dialog).not.toHaveTextContent(WARNING);
    expect(panel()).not.toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to Shoresh' })).toBeInTheDocument();
    expect(await loadAccount()).toBeNull();
    expect(await db.learners.count()).toBe(1);
  });

  it('focuses Sign out before the confirmation opens, and Cancel returns there', async () => {
    const { user } = await signedIn();
    await openAccountMenu(user);
    const button = signOutButton();
    // Like Safari: the click itself does not focus the button.
    act(() => learnerPill().focus());
    fireEvent.click(button);
    await user.click(within(await confirmation()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(button).toHaveFocus();
    expect(panel()).not.toBeNull();
  });

  it('keeps the panel open with the message when sign-out fails, and closing clears it', async () => {
    const { user, device } = await signedIn();
    await openAccountMenu(user);
    device.online = false;
    await confirmSignOut(user);
    expect(await within(panel()!).findByRole('alert')).toHaveTextContent(OFFLINE);
    expect(await loadAccount()).not.toBeNull();

    await user.click(learnerPill());
    expect(panel()).toBeNull();
    await openAccountMenu(user);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens again with the message when it was closed before sign-out failed', async () => {
    const { user, device } = await signedIn();
    await openAccountMenu(user);
    let cut: (value: boolean) => void = () => undefined;
    const held = new Promise<boolean>((resolve) => (cut = resolve));
    device.gate = (call) => (call.path === '/api/auth/signout' ? held : true);
    await confirmSignOut(user);
    await waitFor(() => expect(device.callsTo('POST', '/api/auth/signout')).toHaveLength(1));
    await user.click(screen.getByRole('main'));
    expect(panel()).toBeNull();
    await act(async () => cut(false));
    await waitFor(() => expect(panel()).not.toBeNull());
    expect(within(panel()!).getByRole('alert')).toHaveTextContent(OFFLINE);
  });

  it('closes on Escape from anywhere and returns focus to the pill', async () => {
    const user = await withoutAccounts('/words/new');
    await openAccountMenu(user);
    act(() => screen.getByRole('textbox', { name: 'English' }).focus());
    await user.keyboard('{Escape}');
    expect(panel()).toBeNull();
    expect(learnerPill()).toHaveFocus();
  });

  it('leaves an Escape that something else handled alone', async () => {
    const user = await withoutAccounts();
    await openAccountMenu(user);
    const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    handled.preventDefault();
    act(() => void document.body.dispatchEvent(handled));
    expect(panel()).not.toBeNull();
  });

  it('closes only the confirmation on Escape, then the panel on the next one', async () => {
    const { user } = await signedIn();
    await openAccountMenu(user);
    await user.click(signOutButton());
    await confirmation();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(panel()).not.toBeNull();
    expect(signOutButton()).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(panel()).toBeNull();
    expect(learnerPill()).toHaveFocus();
  });

  it('stays open for presses in the panel and the confirmation, and closes on a press outside', async () => {
    const { user } = await signedIn();
    await openAccountMenu(user);
    await user.click(within(panel()!).getByText('Learner'));
    await user.click(signOutButton());
    const dialog = await confirmation();
    await user.click(within(dialog).getByRole('heading', { name: 'Sign out?' }));
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(panel()).not.toBeNull();
    await user.click(screen.getByRole('main'));
    expect(panel()).toBeNull();
  });

  it('closes on a page change', async () => {
    const user = await withoutAccounts();
    await openAccountMenu(user);
    // A click with no pointer press, as a key on a link does: only the page change can close it.
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Roots' }));
    await screen.findByRole('heading', { level: 1, name: 'Roots' });
    expect(panel()).toBeNull();
  });

  it('warns that unfinished work is lost only when something is unsaved', async () => {
    const { user } = await signedIn('/words/new');
    const english = await screen.findByRole('textbox', { name: 'English' });
    await openAccountMenu(user);
    await user.click(signOutButton());
    expect(await confirmation()).not.toHaveTextContent(WARNING);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));

    await user.type(english, 'house');
    await openAccountMenu(user);
    await user.click(signOutButton());
    expect(await confirmation()).toHaveTextContent(WARNING);
  });

  it('closes the confirmation with the panel on a page change', async () => {
    const { user } = await signedIn();
    await openAccountMenu(user);
    await user.click(signOutButton());
    await confirmation();
    // The memory router has no Back button: a click with no pointer press changes the page.
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Roots' }));
    await screen.findByRole('heading', { level: 1, name: 'Roots' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(panel()).toBeNull();
    expect(await loadAccount()).not.toBeNull();
  });

  it('closes on a press on the on-screen Hebrew keyboard', async () => {
    const user = await withoutAccounts('/words/new');
    await user.click(await screen.findByRole('button', { name: 'Hebrew keyboard: Hebrew' }));
    const keyboard = await screen.findByRole('group', { name: 'Hebrew keyboard' });
    await openAccountMenu(user);
    expect(keyboard).toBeInTheDocument();
    await user.click(within(keyboard).getByRole('button', { name: 'alef' }));
    expect(panel()).toBeNull();
  });
});
