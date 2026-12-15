// Shown on every screen while the session has ended: the app keeps working, and Sign in again
// opens the code step for the same email without touching any data. One line and a button until
// it is opened. It sits above the page, or after it when it appears during a form or a review, so
// it never pushes what the learner is working on (its own open code step does not count as work). The place is decided again on the next screen.

import { Fragment, useEffect, useId, useLayoutEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useToast } from '../../components/Toast';
import { useAccount, useSyncStatus } from '../../state/AccountState';
import { useAppState } from '../../state/AppState';
import { isBusyApart, setBusy } from '../../state/busy';
import { CodeForm } from './SignInPage';
import './account.css';

/** The notice's own busy key: its open code step holds an update reload, but never moves the notice. */
const NOTICE_KEY = 'sync-notice-code';

/** Tells the learner once when a sync moved or renamed the learner they were in. */
export function LearnerMovedToast() {
  const { learnerMoved } = useAppState();
  const toast = useToast();
  const n = learnerMoved?.n ?? 0;
  useEffect(() => {
    if (learnerMoved === null) return;
    toast.show(
      <>
        {learnerMoved.firstSync && 'Your words were added to your account. '}
        {learnerMoved.renamed ? 'This learner is now called ' : 'You are now in '}
        <bdi>{learnerMoved.name}</bdi>.
      </>,
    );
    // Once for each change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);
  return null;
}

function Bar({ email }: { email: string }) {
  const { requestCode, resumeSignIn } = useAccount();
  const status = useSyncStatus();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const labelId = useId();

  // While the code step is open an update reload waits. A layout effect, like the screens' own marks.
  useLayoutEffect(() => {
    setBusy(NOTICE_KEY, open);
    return () => setBusy(NOTICE_KEY, false);
  }, [open]);

  return (
    <section className="sync-notice" aria-labelledby={labelId}>
      <p className="sync-notice-line">
        <strong id={labelId}>You are signed out</strong>
        <span>. Your words stay on this device.</span>
        {status.rejected > 0 && (
          <span className="error">
            {' '}
            {status.rejected === 1 ? '1 change' : `${status.rejected} changes`} could not be saved to your account.
          </span>
        )}
      </p>
      {open ? (
        <CodeForm
          email={email}
          autoSend
          resend={() => requestCode(email)}
          verify={async (code) => {
            const result = await resumeSignIn(email, code);
            toast.show('Signed in again.');
            // The code step goes away: focus goes to the page, not to a control that is gone.
            document.getElementById('main')?.focus({ preventScroll: true });
            return result;
          }}
        />
      ) : (
        <button type="button" className="primary" onClick={() => setOpen(true)}>
          Sign in again
        </button>
      )}
    </section>
  );
}

/** The page (`children`) with the notice above or after it. */
export function SyncNotice({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const { mode, gate, account } = useAccount();
  const status = useSyncStatus();
  const [after, setAfter] = useState(false);
  const email = mode === 'required' && gate.kind === 'ready' && status.state === 'signed-out' ? (account?.email ?? null) : null;
  const shown = email !== null;

  // Decided when the notice appears and again on each new screen, never in between: that would
  // move the page under the learner. By now the screen that was left is no longer busy (screens
  // mark themselves in layout effects too), and nothing has been painted yet.
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- whether a screen is busy is known only after it has drawn
    if (shown) setAfter(isBusyApart(NOTICE_KEY));
  }, [shown, pathname]);

  // Keyed, so a change of place moves the notice and keeps its state: an open code step stays open.
  const page = <Fragment key="page">{children}</Fragment>;
  const notice = email !== null && <Bar key="notice" email={email} />;
  return <>{after ? [page, notice] : [notice, page]}</>;
}
