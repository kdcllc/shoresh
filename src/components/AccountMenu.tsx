// The learner pill of the header and the panel it opens: the signed-in email, the learner choice
// and Sign out. The email is only ever text on the page, never an attribute.

import { useEffect, useId, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useSignOut } from '../features/account/useSignOut';
import { EmailText } from '../features/admin/EmailText';
import { useAccount, useSyncStatus } from '../state/AccountState';
import { useAppState } from '../state/AppState';
import { Icon } from './Icon';

export function AccountMenu() {
  const { learner, learners, switchLearner } = useAppState();
  const { mode, account } = useAccount();
  const status = useSyncStatus();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [openPath, setOpenPath] = useState(pathname);
  const rootRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const selectId = useId();
  // A sign-out that fails after the panel was closed opens it again, with the message.
  const { ask, cancel, alert, dialog, setError } = useSignOut({ onFailure: () => setOpen(true) });
  const email = mode === 'required' ? account?.email : undefined;

  // A page change closes the panel and its confirmation.
  if (openPath !== pathname) {
    setOpenPath(pathname);
    setOpen(false);
    cancel();
    setError(null);
  }

  useEffect(() => {
    if (!open) return undefined;
    function close() {
      setOpen(false);
      setError(null);
    }
    function onKeyDown(event: KeyboardEvent) {
      // The confirmation prevents the Escape it handles. Its state cannot be asked instead:
      // a browser has closed it by the time the key gets here.
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      close();
      pillRef.current?.focus();
    }
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) close();
    }
    document.addEventListener('keydown', onKeyDown);
    // On `window`, capturing: the on-screen Hebrew keyboard stops its presses there.
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, setError]);

  function toggle() {
    if (open) setError(null);
    setOpen(!open);
  }

  return (
    <div className="learner-switch" ref={rootRef}>
      <button
        type="button"
        ref={pillRef}
        className="learner-pill"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        disabled={learner === null}
        onClick={toggle}
      >
        <Icon name="learner" size={20} />
        <bdi>{learner ? learner.name : '…'}</bdi>
        <span className="visually-hidden">, account and learner</span>
        <Icon name="chevron" size={16} className="learner-chevron" />
      </button>
      {open && (
        <div id={panelId} className="account-panel">
          {email !== undefined && (
            <p className="account-panel-who">
              {status.state === 'signed-out' ? 'Your sign-in has ended for' : 'Signed in as'} <bdi>
                <EmailText email={email} />
              </bdi>
            </p>
          )}
          <div className="field">
            <label htmlFor={selectId}>Learner</label>
            <select
              id={selectId}
              aria-label="Switch learner"
              value={learner?.id ?? ''}
              disabled={learner === null}
              onChange={(e) => void switchLearner(e.target.value)}
            >
              {learner === null && <option value="">Loading…</option>}
              {learners.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          {email !== undefined && (
            <>
              <button type="button" className="account-panel-sign-out" onClick={ask}>
                Sign out
              </button>
              {alert}
            </>
          )}
        </div>
      )}
      {dialog}
    </div>
  );
}
