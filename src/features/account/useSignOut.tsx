// Signing out, for the header's account panel and the Account card of Settings: the confirmation,
// the call and the message when it fails. The texts live here and nowhere else.

import { useCallback, useState, type MouseEvent } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ApiError } from '../../data/apiClient';
import { useAccount, useSyncStatus } from '../../state/AccountState';
import { isBusy } from '../../state/busy';
import { messageFor } from './SignInPage';

/** `onFailure` is called after the message of a failed sign-out is set. */
export function useSignOut({ onFailure }: { onFailure?: () => void } = {}) {
  const { signOut } = useAccount();
  const status = useSyncStatus();
  const [asking, setAsking] = useState(false);
  const [unfinished, setUnfinished] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The message can be drawn behind the bottom bar on a phone: bring it into view.
  const showAlert = useCallback((element: HTMLParagraphElement | null) => {
    element?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  /** For the Sign out button: opens the confirmation. */
  function ask(event: MouseEvent<HTMLButtonElement>) {
    // Safari does not focus a clicked button; Cancel has to return here.
    event.currentTarget.focus();
    setUnfinished(isBusy());
    setAsking(true);
  }

  /** Closes the confirmation without signing out. */
  function cancel() {
    setAsking(false);
  }

  async function signOutNow() {
    setAsking(false);
    setError(null);
    try {
      await signOut();
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'offline'
          ? 'You need a connection to sign out. Connect, then try again.'
          : messageFor(err, 'sync'),
      );
      onFailure?.();
    }
  }

  const alert = error !== null && (
    <p ref={showAlert} className="error" role="alert">
      {error}
    </p>
  );

  const dialog = (
    <ConfirmDialog
      open={asking}
      title="Sign out?"
      confirmLabel="Sign out"
      danger={false}
      onConfirm={() => void signOutNow()}
      onCancel={cancel}
    >
      <p>Your words stay on this device. Signing out needs a connection.</p>
      {status.pending && (
        <p>Some changes are not synced yet. They stay on this device and sync the next time you sign in to this account.</p>
      )}
      {unfinished && <p>Signing out discards anything on this screen that is not finished or not saved.</p>}
    </ConfirmDialog>
  );

  /** `setError` lets a screen with more actions show their messages in the same place. */
  return { ask, cancel, alert, dialog, setError };
}
