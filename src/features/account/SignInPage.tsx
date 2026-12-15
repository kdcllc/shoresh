// The screen shown in place of the app until a learner is signed in and the first sync is done:
// email step, code step, the question about another account's words, the first sync and an
// account deletion that has not finished. The rules live in src/state/AccountState.tsx.

import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { usePageTitle } from '../../components/usePageTitle';
import { ApiError } from '../../data/apiClient';
import { CODE_LENGTH, type ApiErrorCode } from '../../domain/api';
import { useBusy } from '../../state/appUpdate';
import { saveCopies, useAccount, type Failure, type SignInResult } from '../../state/AccountState';
import { WelcomeDetails, WelcomeIntro } from '../welcome/Welcome';
import './account.css';

type Context = 'email' | 'code' | 'sync' | 'delete';

/** "in about 5 minutes": how long until a `too-many` answer lets the learner try again. */
function whenText(seconds: number | undefined): string {
  if (seconds === undefined) return 'in a little while';
  if (seconds < 90) return 'in about a minute';
  if (seconds < 3600) return `in about ${Math.ceil(seconds / 60)} minutes`;
  if (seconds < 86_400) {
    const hours = Math.ceil(seconds / 3600);
    return hours === 1 ? 'in about 1 hour' : `in about ${hours} hours`;
  }
  return 'tomorrow';
}

/** One plain message for every API error code the account calls can return; each says what to do. */
// eslint-disable-next-line react-refresh/only-export-components
export function messageForCode(code: ApiErrorCode, context: Context, retryAfterSeconds?: number): string {
  switch (code) {
    case 'offline':
      return 'You are offline. Connect to the internet, then try again.';
    case 'bad-request':
      if (context === 'email') return 'That does not look like an email address. Check it and try again.';
      if (context === 'code') return `That is not a code. Type the ${CODE_LENGTH} digits from the email.`;
      return 'The server could not read the request. Try again in a minute.';
    case 'forbidden':
      return 'Something blocked this request. Reload the page, then try again.';
    case 'signed-out':
      if (context === 'code') return 'Your sign-in ended before the code was checked. Send a new code.';
      return 'Your sign-in has ended. Sign in again, then try again.';
    case 'wrong-code':
      return 'That code is not right. Check the email and type it again, or send a new code.';
    case 'code-expired':
      return 'That code has expired or was tried too many times. Send a new code.';
    case 'too-many':
      return `Too many tries. Try again ${whenText(retryAfterSeconds)}.`;
    case 'too-large':
      return 'That was too long to send. Shorten it and try again.';
    case 'mail-failed':
      return 'The email could not be sent. Wait a minute, then send a new code.';
    case 'not-configured':
      return 'Signing in is not set up on this server yet. Try again later.';
    case 'not-found':
      return 'The server could not find that. Try again.';
    case 'pealim-refused':
    case 'pealim-failed':
    case 'server-error':
      return 'Something went wrong on the server. Try again in a minute.';
  }
}

/** The message for whatever was thrown by an account call. */
// eslint-disable-next-line react-refresh/only-export-components
export function messageFor(error: unknown, context: Context): string {
  if (error instanceof ApiError) return messageForCode(error.code, context, error.retryAfterSeconds);
  return messageForCode('server-error', context);
}

function failureText(failure: Failure, context: Context): string {
  return messageForCode(failure.code, context, failure.retryAfterSeconds);
}

/** Moves focus to an element once it is on screen; `ref` names the element. */
function useFocusOnMount<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}

/** Saves one file per learner; says how many, or why not. */
export function SaveCopy() {
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const working = useRef(false);

  async function onSave() {
    if (working.current) return;
    working.current = true;
    setMessage(null);
    try {
      const n = await saveCopies();
      setMessage({ kind: 'ok', text: n === 0 ? 'There are no words to save.' : n === 1 ? 'Saved 1 file.' : `Saved ${n} files, one for each learner.` });
    } catch {
      setMessage({ kind: 'error', text: 'Could not save a copy. Try again.' });
    } finally {
      working.current = false;
    }
  }

  return (
    <>
      <button type="button" onClick={() => void onSave()}>
        Save a copy
      </button>
      {message !== null && (
        <p className={message.kind === 'error' ? 'error account-message' : 'notice account-message'} role={message.kind === 'error' ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
    </>
  );
}

/**
 * The code step: one field for the code, with Send a new code and, when `onOtherEmail` is given,
 * Use another email. `autoSend` asks for a code as the step opens (a sign-in that goes on from
 * an account this device already knows).
 */
export function CodeForm({
  email,
  verify,
  resend,
  onOtherEmail,
  autoSend = false,
  holdUpdates = false,
}: {
  email: string;
  verify(code: string): Promise<SignInResult>;
  resend(): Promise<void>;
  onOtherEmail?: () => void;
  autoSend?: boolean;
  /** True on the sign-in screen: an update reload waits while the step is open. SyncNotice holds its own key. */
  holdUpdates?: boolean;
}) {
  const id = useId();
  // The sign-in screen's code step is open: an update waits until it ends. (The notice in
  // SyncNotice holds updates under its own key instead: it must not count itself when it decides
  // where to sit, so it does not pass holdUpdates.)
  useBusy('sign-in-code', holdUpdates);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const busy = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const sentFirst = useRef(false);
  // Focus goes to the field when the step opens and after a message, which belongs to the field.
  const focusField = useRef(true);

  useLayoutEffect(() => {
    if (!focusField.current) return;
    focusField.current = false;
    inputRef.current?.focus({ preventScroll: true });
  });

  async function send(first: boolean) {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setError(null);
    setNotice(null);
    try {
      await resend();
      setCode('');
      setNotice(first ? `We sent a code to ${email}.` : `A new code is on its way to ${email}.`);
    } catch (err) {
      setError(messageFor(err, 'email'));
    } finally {
      busy.current = false;
      setWorking(false);
      focusField.current = true;
    }
  }

  useEffect(() => {
    if (!autoSend || sentFirst.current) return;
    sentFirst.current = true;
    void send(true);
    // Once, when the step opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy.current) return;
    const value = code.replace(/\s+/g, '');
    if (value === '') {
      setNotice(null);
      setError(`Type the ${CODE_LENGTH}-digit code from the email.`);
      focusField.current = true;
      return;
    }
    busy.current = true;
    setWorking(true);
    setError(null);
    setNotice(null);
    let signedIn = false;
    try {
      await verify(value);
      signedIn = true;
    } catch (err) {
      setError(messageFor(err, 'code'));
    } finally {
      busy.current = false;
      setWorking(false);
      // After a sign-in this step is going away; focus is the caller's to place.
      if (!signedIn) focusField.current = true;
    }
  }

  const errorId = `${id}-error`;
  return (
    <form className="account-form" onSubmit={(e) => void onSubmit(e)} noValidate>
      <p>
        Type the {CODE_LENGTH}-digit code from the email we send to <bdi>{email}</bdi>. It works for 10 minutes.
      </p>
      <div className="field">
        <label htmlFor={`${id}-code`}>Code</label>
        <input
          ref={inputRef}
          id={`${id}-code`}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoCapitalize="off"
          spellCheck={false}
          value={code}
          aria-invalid={error !== null || undefined}
          aria-describedby={error !== null ? errorId : undefined}
          onChange={(e) => {
            setCode(e.target.value.replace(/\s+/g, ''));
            setError(null);
          }}
        />
      </div>
      {error !== null && (
        <p id={errorId} className="error" role="alert">
          {error}
        </p>
      )}
      {notice !== null && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="primary" disabled={working}>
          Sign in
        </button>
        <button type="button" disabled={working} onClick={() => void send(false)}>
          Send a new code
        </button>
        {onOtherEmail !== undefined && (
          <button type="button" disabled={working} onClick={onOtherEmail}>
            Use another email
          </button>
        )}
      </div>
    </form>
  );
}

function SignInSteps({ lock, deleted, arrived }: { lock: { email: string; accountId: string } | null; deleted: boolean; arrived: boolean }) {
  const { requestCode, verifyCode, holdsWords } = useAccount();
  const [step, setStep] = useState<'email' | 'code'>(lock !== null ? 'code' : 'email');
  const [email, setEmail] = useState(lock?.email ?? '');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusField = useRef(false);
  const errorId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Arriving from Cancel, a sign-out or a deletion: the screen they were on is gone, so the heading takes focus.
  useEffect(() => {
    if (arrived) headingRef.current?.focus({ preventScroll: true });
  }, [arrived]);

  useLayoutEffect(() => {
    if (!focusField.current) return;
    focusField.current = false;
    inputRef.current?.focus({ preventScroll: true });
  });

  async function onEmail(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy.current) return;
    const value = email.trim();
    if (!/^\S+@\S+$/.test(value)) {
      setError('Enter your email address, for example name@example.com.');
      focusField.current = true;
      return;
    }
    busy.current = true;
    setSending(true);
    setError(null);
    try {
      await requestCode(value);
      setEmail(value);
      setStep('code');
    } catch (err) {
      setError(messageFor(err, 'email'));
      focusField.current = true;
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  return (
    <>
      <h1 ref={headingRef} tabIndex={-1}>
        Sign in to Shoresh
      </h1>
      {deleted && (
        <p className="notice" role="status">
          Your account was deleted. The words on this device stay here.
        </p>
      )}
      {lock !== null && (
        <p className="notice">
          Your sign-in ended before your words were all in step. Sign in again as <bdi>{lock.email}</bdi> to finish.
        </p>
      )}
      {lock === null && step === 'email' && <WelcomeIntro />}
      {holdsWords && (
        <div className="account-safe">
          <p>Your words are safe on this device. They stay here whether or not you sign in.</p>
          <div className="actions">
            <SaveCopy />
          </div>
        </div>
      )}
      {step === 'email' ? (
        <form className="account-form" onSubmit={(e) => void onEmail(e)} noValidate>
          <p>Sign in to keep the same words on every device. We email you a code; there is no password.</p>
          <div className="field">
            <label htmlFor="sign-in-email">Email</label>
            <input
              ref={inputRef}
              id="sign-in-email"
              type="email"
              autoComplete="email"
              autoCapitalize="off"
              spellCheck={false}
              value={email}
              aria-invalid={error !== null || undefined}
              aria-describedby={error !== null ? errorId : undefined}
              onChange={(e) => {
                setEmail(e.target.value);
                setError(null);
              }}
            />
          </div>
          {error !== null && (
            <p id={errorId} className="error" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="submit" className="primary" disabled={sending}>
              Send me a code
            </button>
          </div>
        </form>
      ) : (
        <CodeForm
          email={email}
          verify={(code) => verifyCode(email, code)}
          resend={() => requestCode(email)}
          autoSend={lock !== null}
          holdUpdates
          {...(lock === null
            ? {
                onOtherEmail: () => {
                  setError(null);
                  focusField.current = true;
                  setStep('email');
                },
              }
            : {})}
        />
      )}
      {lock === null && step === 'email' && <WelcomeDetails />}
    </>
  );
}

function QuestionView() {
  const { gate, confirmReplace, cancelReplace } = useAccount();
  const headingRef = useFocusOnMount<HTMLHeadingElement>();
  const [error, setError] = useState<string | null>(null);
  if (gate.kind !== 'question') return null;
  const { info, unsynced, working, ownerEmail } = gate;

  return (
    <>
      <h1 ref={headingRef} tabIndex={-1}>
        This device has another account&apos;s words
      </h1>
      {ownerEmail !== null ? (
        <p>
          The words on this device were being added to <bdi>{ownerEmail}</bdi> when that stopped, and some of them may already be
          mixed with that account&apos;s words. You signed in as <bdi>{info.email}</bdi>. Nothing has been sent or changed yet.
        </p>
      ) : (
        <p>
          You signed in as <bdi>{info.email}</bdi>, but the words on this device belong to a different account. Nothing has been
          sent or changed yet.
        </p>
      )}
      <p>
        To continue, the words on this device are removed and replaced by the words of <bdi>{info.email}</bdi>. Or cancel to keep
        the words and sign out.
      </p>
      {unsynced && (
        <p className="error" role="alert">
          Some changes on this device were never synced to their account. If you continue, they are lost for good. Save a copy first
          to keep them.
        </p>
      )}
      {error !== null && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button
          type="button"
          className="primary danger"
          disabled={working}
          onClick={() => {
            setError(null);
            void confirmReplace().catch(() => setError('The words on this device could not be removed. Nothing was sent. Try again.'));
          }}
        >
          Remove the words on this device and continue
        </button>
        <SaveCopy />
        <button type="button" disabled={working} onClick={() => void cancelReplace()}>
          Cancel
        </button>
      </div>
    </>
  );
}

function FirstSyncView() {
  const { gate, retryFirstSync, holdsWords } = useAccount();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const failed = gate.kind === 'first-sync' && gate.failure !== null;

  // Each state is a new screen: the heading says which, and holds focus.
  useLayoutEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [failed]);

  if (gate.kind !== 'first-sync') return null;
  const { failure } = gate;
  if (failure === null) {
    return (
      <>
        <h1 ref={headingRef} tabIndex={-1}>
          Getting your words ready
        </h1>
        <p role="status">Syncing your words with your account. This can take a minute.</p>
      </>
    );
  }
  const signedOut = failure.status === 401 || failure.code === 'signed-out';
  return (
    <>
      <h1 ref={headingRef} tabIndex={-1}>
        We could not finish getting your words
      </h1>
      <p className="error" role="alert">
        {failureText(failure, 'sync')}
      </p>
      <p>Your words on this device are safe. Nothing has been lost.</p>
      <div className="actions">
        <button type="button" className="primary" onClick={retryFirstSync}>
          {signedOut ? 'Sign in again' : 'Try again'}
        </button>
        {holdsWords && <SaveCopy />}
      </div>
    </>
  );
}

function DeletingView() {
  const { gate, retryDeletion, holdsWords } = useAccount();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const failed = gate.kind === 'deleting' && gate.failure !== null;

  useLayoutEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [failed]);

  if (gate.kind !== 'deleting') return null;
  const { failure } = gate;
  if (failure === null) {
    return (
      <>
        <h1 ref={headingRef} tabIndex={-1}>
          Deleting your account
        </h1>
        <p role="status">Removing your account from the server. The words on this device stay here.</p>
      </>
    );
  }
  return (
    <>
      <h1 ref={headingRef} tabIndex={-1}>
        We could not finish deleting your account
      </h1>
      <p className="error" role="alert">
        {failureText(failure, 'delete')}
      </p>
      <p>The deletion is remembered and goes on the next time you open Shoresh with a connection. Your words on this device are safe.</p>
      <div className="actions">
        <button type="button" className="primary" onClick={retryDeletion}>
          Try again
        </button>
        {holdsWords && <SaveCopy />}
      </div>
    </>
  );
}

export function SignInPage() {
  const { gate } = useAccount();
  usePageTitle(gate.kind === 'loading' ? 'Shoresh' : 'Sign in');

  let body;
  switch (gate.kind) {
    case 'deleting':
      body = <DeletingView />;
      break;
    case 'question':
      body = <QuestionView />;
      break;
    case 'first-sync':
      body = <FirstSyncView />;
      break;
    case 'sign-in':
      // A new key per lock: the steps start again for another reason to sign in.
      body = <SignInSteps key={gate.lock?.accountId ?? 'new'} lock={gate.lock} deleted={gate.deleted} arrived={gate.focus === true} />;
      break;
    default:
      body = <p role="status">Loading…</p>;
  }

  return (
    <div className="app">
      <main id="main" className="app-main account-screen" tabIndex={-1}>
        <div className="card account-card">{body}</div>
      </main>
    </div>
  );
}
