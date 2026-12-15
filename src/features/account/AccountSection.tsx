// The Account card of Settings: who is signed in, how syncing is going, Sync now, Sign out and
// Delete my account. Absent when the app runs without accounts.

import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Icon } from '../../components/Icon';
import { ApiError } from '../../data/apiClient';
import { useAccount, useSyncStatus } from '../../state/AccountState';
import type { SyncStatus } from '../../state/syncEngine';
import { messageFor } from './SignInPage';
import './account.css';

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** The line under the email: "Last synced …" or what is wrong. */
function statusText(status: SyncStatus): string {
  const last = status.lastSyncedAt !== undefined ? ` Last synced ${when(status.lastSyncedAt)}.` : '';
  switch (status.state) {
    case 'syncing':
      return 'Syncing…';
    case 'offline':
      return `You are offline. Changes sync when you are back online.${last}`;
    case 'failed':
      return `The last sync did not finish. It tries again by itself.${last}`;
    case 'signed-out':
      return last.trim(); // the Account section says the rest itself
    case 'idle':
      return status.lastSyncedAt !== undefined ? `Last synced ${when(status.lastSyncedAt)}.` : 'Not synced yet.';
  }
}

export function AccountSection() {
  const { mode, account, engine, signOut, deleteAccount } = useAccount();
  const status = useSyncStatus();
  const [confirming, setConfirming] = useState<'sign-out' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  // The message sits below the buttons, often behind the bottom bar on a phone: bring it into view.
  useEffect(() => {
    if (error !== null) errorRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [error]);

  if (mode !== 'required' || account === null) return null;

  async function onSignOut() {
    setConfirming(null);
    setError(null);
    try {
      await signOut();
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'offline'
          ? 'You need a connection to sign out. Connect, then try again.'
          : messageFor(err, 'sync'),
      );
    }
  }

  async function onDelete() {
    setConfirming(null);
    setError(null);
    try {
      await deleteAccount();
    } catch (err) {
      setError(messageFor(err, 'delete'));
    }
  }

  // Sync now and Delete my account need a live session; Sign out still works without one.
  const ended = status.state === 'signed-out';

  return (
    <section className="card settings-card" aria-labelledby="settings-account">
      <h2 id="settings-account">Account</h2>
      {ended ? (
        <p>
          Your sign-in for <bdi>{account.email}</bdi> has ended. Your words stay on this device. Use Sign in again in the notice on
          this page to sync.
        </p>
      ) : (
        <p>
          Signed in as <bdi>{account.email}</bdi>. Your words are kept on this device and in your account, and stay in step on
          every device you sign in on.
        </p>
      )}
      <p className="sync-status" role="status">
        {status.state === 'idle' && status.lastSyncedAt !== undefined && <Icon name="check" size={18} />}
        <span>
          {statusText(status)}
          {status.pending && status.state !== 'syncing' ? ' Some changes are waiting to sync.' : ''}
          {status.rejected > 0
            ? ` ${status.rejected === 1 ? '1 change' : `${status.rejected} changes`} could not be saved to your account.`
            : ''}
        </span>
      </p>
      <div className="actions">
        {!ended && (
          <button type="button" className="primary" onClick={() => void engine?.syncNow()}>
            Sync now
          </button>
        )}
        <button type="button" onClick={() => setConfirming('sign-out')}>
          Sign out
        </button>
        {!ended && (
          <button type="button" className="danger" onClick={() => setConfirming('delete')}>
            Delete my account
          </button>
        )}
      </div>
      {error !== null && (
        <p ref={errorRef} className="error" role="alert">
          {error}
        </p>
      )}

      <ConfirmDialog
        open={confirming === 'sign-out'}
        title="Sign out?"
        confirmLabel="Sign out"
        danger={false}
        onConfirm={() => void onSignOut()}
        onCancel={() => setConfirming(null)}
      >
        <p>Your words stay on this device. Signing out needs a connection.</p>
        {status.pending && (
          <p>
            Some changes are not synced yet. They stay on this device and sync the next time you sign in to this account.
          </p>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirming === 'delete'}
        title="Delete my account?"
        confirmLabel="Delete my account"
        onConfirm={() => void onDelete()}
        onCancel={() => setConfirming(null)}
      >
        <p>This deletes your account and the copy of your words kept on the server. It cannot be undone.</p>
        <p>The words on this device stay here.</p>
      </ConfirmDialog>
    </section>
  );
}
