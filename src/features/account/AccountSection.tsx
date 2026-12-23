// The Account card of Settings: who is signed in, how syncing is going, Sync now, Sign out and
// Delete my account. Absent when the app runs without accounts.

import { useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Icon } from '../../components/Icon';
import { useAccount, useSyncStatus } from '../../state/AccountState';
import type { SyncStatus } from '../../state/syncEngine';
import { messageFor } from './SignInPage';
import { useSignOut } from './useSignOut';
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
  const { mode, account, engine, deleteAccount } = useAccount();
  const status = useSyncStatus();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // One place for the message of both actions: starting either clears it.
  const signOut = useSignOut();

  if (mode !== 'required' || account === null) return null;

  async function onDelete() {
    setConfirmingDelete(false);
    signOut.setError(null);
    try {
      await deleteAccount();
    } catch (err) {
      signOut.setError(messageFor(err, 'delete'));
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
        <button type="button" onClick={signOut.ask}>
          Sign out
        </button>
        {!ended && (
          <button type="button" className="danger" onClick={() => setConfirmingDelete(true)}>
            Delete my account
          </button>
        )}
      </div>
      {signOut.alert}

      {signOut.dialog}

      <ConfirmDialog
        open={confirmingDelete}
        title="Delete my account?"
        confirmLabel="Delete my account"
        onConfirm={() => void onDelete()}
        onCancel={() => setConfirmingDelete(false)}
      >
        <p>This deletes your account and the copy of your words kept on the server. It cannot be undone.</p>
        <p>The words on this device stay here.</p>
      </ConfirmDialog>
    </section>
  );
}
