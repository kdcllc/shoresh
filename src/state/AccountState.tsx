// The account of this device: who is signed in, which screen the gate shows, the sync engine
// and the actions the screens call. The screens hold no sync logic; they call what is here.
// With `mode: 'off'` (tests, or no provider) nothing here runs and the app works as before.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { ApiError, type ApiClient } from '../data/apiClient';
import { db, getSetting, listLearners, setSetting } from '../data/db';
import { exportLearner } from '../data/exportImport';
import { hasPending, wipeLearningData } from '../data/syncStore';
import type { AccountInfo, ApiErrorCode } from '../domain/api';
import { checkLink, loadAccount, loadLink, saveSignedIn, signOutLocally, unlink } from './account';
import { whenIdle } from './busy';
import { createSyncEngine, type SyncEngine, type SyncStatus } from './syncEngine';

export type AccountMode = 'required' | 'off';

/** Why a first sync or a deletion could not finish. */
export interface Failure {
  code: ApiErrorCode;
  status: number;
  retryAfterSeconds?: number;
}

/** The screen the gate shows in place of the app (everything but `ready`). */
export type Gate =
  | { kind: 'loading' }
  /** An account deletion that has not finished; `failure` is null while a call is running. */
  | { kind: 'deleting'; failure: Failure | null }
  /** `lock` is set when only this account may sign in again (a first sync that lost its session). */
  | { kind: 'sign-in'; lock: { email: string; accountId: string } | null; deleted: boolean; focus?: boolean }
  /** The learner signed in as another account than the one this device's words belong to. */
  | {
      kind: 'question';
      info: AccountInfo;
      unsynced: boolean;
      working: boolean;
      /** Set when a first sync for this account was unfinished: the words may be mixed with its rows. */
      ownerEmail: string | null;
    }
  /** The first sync of `info`; `failure` is null while it runs. */
  | { kind: 'first-sync'; info: AccountInfo; failure: Failure | null }
  | { kind: 'ready' };

/** What signing in with a code led to. */
export type SignInResult = 'ok';

export type AppliedListener = (firstSync: Promise<boolean>) => void;

export interface AccountValue {
  mode: AccountMode;
  gate: Gate;
  /** The signed-in account while the app is shown; null otherwise. */
  account: AccountInfo | null;
  /** True when this device holds words or stories (offers "Save a copy"). */
  holdsWords: boolean;
  engine: SyncEngine | null;
  requestCode(email: string): Promise<void>;
  /** Checks the code. Throws `ApiError`. Moves the gate on when it succeeds. */
  verifyCode(email: string, code: string): Promise<SignInResult>;
  /** The code step of the notice: signs in again as the account already on this device. */
  resumeSignIn(email: string, code: string): Promise<SignInResult>;
  retryFirstSync(): void;
  /** The learner chose to replace this device's words with the other account's. */
  confirmReplace(): Promise<void>;
  /** The learner chose to keep the words: signs out again. */
  cancelReplace(): Promise<void>;
  /** Needs a connection; throws `ApiError` when the server cannot be reached. */
  signOut(): Promise<void>;
  deleteAccount(): Promise<void>;
  retryDeletion(): void;
  /** Calls `listener` after a sync changed rows; the promise is true when a first sync has just finished. */
  subscribeApplied(listener: AppliedListener): () => void;
}

function off(): never {
  throw new Error('AccountProvider is missing');
}

const NO_SUBSCRIBE = (): (() => void) => () => undefined;

const FALLBACK: AccountValue = {
  mode: 'off',
  gate: { kind: 'ready' },
  account: null,
  holdsWords: false,
  engine: null,
  requestCode: off,
  verifyCode: off,
  resumeSignIn: off,
  retryFirstSync: off,
  confirmReplace: off,
  cancelReplace: off,
  signOut: off,
  deleteAccount: off,
  retryDeletion: off,
  subscribeApplied: NO_SUBSCRIBE,
};

const AccountContext = createContext<AccountValue>(FALLBACK);

/** The `settings` key that remembers an account deletion that has not finished. */
export const PENDING_DELETION_KEY = 'pendingDeletion';
/**
 * The `settings` key naming the account whose first sync has begun and not finished. Until it
 * finishes, the rows on this device may be that account's, so no other email gets them unasked.
 */
export const FIRST_SYNC_OWNER_KEY = 'firstSyncOwner';
/** Most calls to the deletion endpoint in one go; each call removes one slice of the account. */
const MAX_DELETE_CALLS = 500;

const IDLE: SyncStatus = { state: 'idle', pending: false, rejected: 0 };

function failureOf(error: unknown): Failure {
  if (error instanceof ApiError) {
    return {
      code: error.code,
      status: error.status,
      ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
    };
  }
  return { code: 'server-error', status: 0 };
}

function sameEmail(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

interface Owner {
  accountId: string;
  email: string;
}

/** Read from the settings table each time, never from memory: another tab may have set or cleared it. */
async function readOwner(): Promise<Owner | null> {
  const row = await db.settings.get(FIRST_SYNC_OWNER_KEY);
  const v = row?.value as Partial<Owner> | undefined;
  if (typeof v?.accountId !== 'string' || typeof v.email !== 'string') return null;
  // A first sync that finished (by any route) saved the link: the owner is history.
  const link = await loadLink();
  if (link !== null && link.accountId === v.accountId) {
    await db.settings.delete(FIRST_SYNC_OWNER_KEY);
    return null;
  }
  return { accountId: v.accountId, email: v.email };
}

async function setOwner(info: AccountInfo): Promise<void> {
  await db.settings.put({ key: FIRST_SYNC_OWNER_KEY, value: { accountId: info.accountId, email: info.email } });
}

async function clearOwner(): Promise<void> {
  await db.settings.delete(FIRST_SYNC_OWNER_KEY);
}

/** Stores the signed-in account; before a first sync the owner is recorded in the same step. */
async function storeAccount(info: AccountInfo, firstSync: boolean): Promise<void> {
  if (firstSync) await setOwner(info);
  await saveSignedIn(info);
}

function isSignedOut(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.code === 'signed-out');
}

// --- saving a copy: one file per learner ---

// eslint-disable-next-line react-refresh/only-export-components
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// eslint-disable-next-line react-refresh/only-export-components
export function fileSafe(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|]/g, '-').trim();
  return safe === '' ? 'learner' : safe;
}

/** Hands `text` to the browser as a downloaded file. */
// eslint-disable-next-line react-refresh/only-export-components
export function download(text: string, fileName: string): void {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  // The link never enters the document: Microsoft Clarity watches the document and would read the file name.
  a.click();
  // Revoke later: revoking right after click() can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** True when this device holds a word or a story. */
// eslint-disable-next-line react-refresh/only-export-components
export async function deviceHoldsWords(): Promise<boolean> {
  return (await db.words.count()) > 0 || (await db.stories.count()) > 0;
}

/** Downloads one export file for each learner who has words or stories. Returns how many files. */
// eslint-disable-next-line react-refresh/only-export-components
export async function saveCopies(): Promise<number> {
  const learners = await listLearners();
  const date = localDate(new Date());
  const used = new Set<string>();
  let saved = 0;
  for (const learner of learners) {
    const file = await exportLearner(learner.id);
    if (file.words.length === 0 && file.stories.length === 0) continue;
    const base = `shoresh-${fileSafe(learner.name)}-${date}`;
    let name = `${base}.json`;
    for (let n = 2; used.has(name); n += 1) name = `${base} (${n}).json`;
    used.add(name);
    download(JSON.stringify(file, null, 2), name);
    saved += 1;
  }
  return saved;
}

export function AccountProvider({
  api,
  mode = 'required',
  children,
}: {
  api: ApiClient;
  mode?: AccountMode;
  children: ReactNode;
}) {
  const [gate, setGateState] = useState<Gate>({ kind: 'loading' });
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [holdsWords, setHoldsWords] = useState(false);
  const gateRef = useRef<Gate>(gate);
  const [listeners] = useState(() => new Set<AppliedListener>());
  /** The account (one id, or none) whose first sync runs behind the open app. */
  const [background] = useState(() => new Set<string>());
  const working = useRef(false);
  const booted = useRef(false);

  const [engine] = useState(() =>
    createSyncEngine({
      api,
      onApplied: () => {
        // The link is saved only when a first sync has finished, and before its rows are announced.
        const ids = [...background];
        const firstSync =
          ids.length === 0
            ? Promise.resolve(false)
            : loadLink().then(
                (link) => link !== null && ids.includes(link.accountId),
                () => false,
              );
        for (const listener of [...listeners]) listener(firstSync);
      },
    }),
  );

  const setGate = useCallback((next: Gate) => {
    gateRef.current = next;
    setGateState(next);
  }, []);

  const subscribeApplied = useCallback((listener: AppliedListener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [listeners]);

  const showApp = useCallback(
    (info: AccountInfo) => {
      setAccount(info);
      setGate({ kind: 'ready' });
      engine.start();
    },
    [engine, setGate],
  );

  /** The first sync of `info`, with the screen that says so. Success shows the app. */
  const runFirstSync = useCallback(
    async (info: AccountInfo) => {
      if (working.current) return;
      working.current = true;
      setGate({ kind: 'first-sync', info, failure: null });
      try {
        await setOwner(info); // before anything is pulled
        await engine.firstSync(info);
        await clearOwner(); // the link is saved: the rows are this account's
      } catch (error) {
        working.current = false;
        setGate({ kind: 'first-sync', info, failure: failureOf(error) });
        return;
      }
      working.current = false;
      showApp(info);
    },
    [engine, setGate, showApp],
  );

  /** Deletes the account on the server, until it says done. A 401 means it is already gone. */
  const runDeletion = useCallback(
    async (accountId: string) => {
      if (working.current) return;
      working.current = true;
      setGate({ kind: 'deleting', failure: null });
      try {
        let done = false;
        for (let i = 0; i < MAX_DELETE_CALLS && !done; i += 1) done = (await api.deleteAccount(accountId)).done;
        if (!done) throw new ApiError(0, 'server-error');
      } catch (error) {
        working.current = false;
        if (!isSignedOut(error)) {
          setGate({ kind: 'deleting', failure: failureOf(error) });
          return;
        }
        working.current = true;
      }
      try {
        await unlink();
        // A start that finishes the deletion may find the deleted account still stored.
        if ((await loadAccount())?.accountId === accountId) await signOutLocally();
        const owner = await db.settings.get(FIRST_SYNC_OWNER_KEY);
        if ((owner?.value as Partial<Owner> | undefined)?.accountId === accountId) await clearOwner();
        await db.settings.delete(PENDING_DELETION_KEY);
      } finally {
        working.current = false;
      }
      setAccount(null);
      setGate({ kind: 'sign-in', lock: null, deleted: true, focus: true });
    },
    [api, setGate],
  );

  // Where the app starts: a deletion to finish, nobody signed in, a first sync to finish, or the app.
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void (async () => {
      try {
        const pending = await getSetting<{ accountId: string } | null>(PENDING_DELETION_KEY, null);
        if (pending !== null && typeof pending.accountId === 'string') {
          void runDeletion(pending.accountId);
          return;
        }
        const info = await loadAccount();
        if (info === null) {
          setGate({ kind: 'sign-in', lock: null, deleted: false });
          return;
        }
        const verdict = await checkLink(info);
        if (verdict === 'linked') showApp(info);
        else if (verdict === 'unlinked') void runFirstSync(info);
        else {
          // Not reachable through the screens (the account is stored after the choice); sign in afresh.
          await signOutLocally();
          setGate({ kind: 'sign-in', lock: null, deleted: false });
        }
      } catch {
        setGate({ kind: 'sign-in', lock: null, deleted: false });
      }
    })();
  }, [runDeletion, runFirstSync, setGate, showApp]);

  useEffect(
    () => () => {
      engine.stop();
    },
    [engine],
  );

  // Whether "Save a copy" is offered: read again whenever the gate shows another screen.
  const kind = gate.kind;
  useEffect(() => {
    if (kind === 'ready' || kind === 'loading') return undefined;
    let cancelled = false;
    void deviceHoldsWords().then(
      (holds) => {
        if (!cancelled) setHoldsWords(holds);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [kind]);

  const requestCode = useCallback((email: string) => api.requestCode(email.trim()), [api]);

  const verifyCode = useCallback(
    async (email: string, code: string): Promise<SignInResult> => {
      const info = await api.verifyCode(email.trim(), code);
      const current = gateRef.current;
      const lock = current.kind === 'sign-in' ? current.lock : null;
      // An unfinished first sync names the account whose rows may be here (read now, not remembered:
      // another tab may have started one). Its email, or the locked one, is the only one that
      // goes on unasked; an account made again under that email counts as the same person.
      const owner = await readOwner();
      const reference = owner?.email ?? lock?.email ?? null;
      const other = reference !== null && !sameEmail(info.email, reference);
      const verdict = other ? 'other-account' : await checkLink(info);
      if (verdict === 'other-account') {
        // The session cookie is already set; the account is stored only after the choice.
        setGate({ kind: 'question', info, unsynced: await hasPending(), working: false, ownerEmail: other ? reference : null });
        return 'ok';
      }
      await storeAccount(info, verdict === 'unlinked');
      if (verdict === 'linked') showApp(info);
      else void runFirstSync(info);
      return 'ok';
    },
    [api, runFirstSync, setGate, showApp],
  );

  /**
   * The notice's code step. The app stays mounted, so typed text, a review and the current
   * screen are untouched. An account made again under the same email gets a first sync in the
   * background (every word goes to it); rows it pulls reach the screens only when nothing is busy.
   */
  const resumeSignIn = useCallback(
    async (email: string, code: string): Promise<SignInResult> => {
      const info = await api.verifyCode(email.trim(), code);
      const stored = await loadAccount();
      const owner = await readOwner();
      const reference = owner?.email ?? stored?.email ?? null;
      const other = reference !== null && !sameEmail(info.email, reference);
      const verdict = other ? 'other-account' : await checkLink(info);
      if (verdict === 'other-account') {
        setGate({ kind: 'question', info, unsynced: await hasPending(), working: false, ownerEmail: other ? reference : null });
        return 'ok';
      }
      await storeAccount(info, verdict === 'unlinked');
      setAccount(info);
      if (verdict === 'linked') {
        engine.start();
      } else {
        // `start()` on an unlinked device repeats the first sync, so a failure is retried there.
        const start = () => engine.start();
        background.add(info.accountId);
        void engine
          .firstSync(info)
          .finally(() => {
            // Its rows may still wait for a review to end: that callback was registered first.
            whenIdle(() => background.delete(info.accountId));
          })
          .then(() => clearOwner().then(start, start), start);
      }
      return 'ok';
    },
    [api, background, engine, setGate],
  );

  const retryFirstSync = useCallback(() => {
    const current = gateRef.current;
    if (current.kind !== 'first-sync' || current.failure === null) return;
    // A lost session needs a new sign-in first; the same email, the same account.
    if (isSignedOut(new ApiError(current.failure.status, current.failure.code))) {
      setGate({ kind: 'sign-in', lock: { email: current.info.email, accountId: current.info.accountId }, deleted: false });
      return;
    }
    void runFirstSync(current.info);
  }, [runFirstSync, setGate]);

  const confirmReplace = useCallback(async () => {
    const current = gateRef.current;
    if (current.kind !== 'question' || current.working) return;
    setGate({ ...current, working: true });
    try {
      await wipeLearningData();
      await unlink();
      await clearOwner();
      await storeAccount(current.info, true);
    } catch (error) {
      setGate(current); // nothing was sent; the question is asked again
      throw error;
    }
    void runFirstSync(current.info);
  }, [runFirstSync, setGate]);

  const cancelReplace = useCallback(async () => {
    const current = gateRef.current;
    if (current.kind !== 'question' || current.working) return;
    setGate({ ...current, working: true });
    await api.signOut().catch(() => undefined);
    engine.stop();
    await signOutLocally();
    setAccount(null);
    setGate({ kind: 'sign-in', lock: null, deleted: false, focus: true });
  }, [api, engine, setGate]);

  const signOut = useCallback(async () => {
    try {
      await api.signOut();
    } catch (error) {
      if (!isSignedOut(error)) throw error;
    }
    engine.stop();
    await signOutLocally();
    setAccount(null);
    setGate({ kind: 'sign-in', lock: null, deleted: false, focus: true });
  }, [api, engine, setGate]);

  const deleteAccount = useCallback(async () => {
    const info = await loadAccount();
    if (info === null) return;
    engine.stop();
    // Remembered first: an interrupted deletion continues at the next start.
    await setSetting(PENDING_DELETION_KEY, { accountId: info.accountId });
    await signOutLocally();
    setAccount(null);
    await runDeletion(info.accountId);
  }, [engine, runDeletion]);

  const retryDeletion = useCallback(() => {
    void (async () => {
      const pending = await getSetting<{ accountId: string } | null>(PENDING_DELETION_KEY, null);
      if (pending !== null) await runDeletion(pending.accountId);
    })();
  }, [runDeletion]);

  const value = useMemo<AccountValue>(
    () => ({
      mode,
      gate,
      account,
      holdsWords,
      engine,
      requestCode,
      verifyCode,
      resumeSignIn,
      retryFirstSync,
      confirmReplace,
      cancelReplace,
      signOut,
      deleteAccount,
      retryDeletion,
      subscribeApplied,
    }),
    [
      mode,
      gate,
      account,
      holdsWords,
      engine,
      requestCode,
      verifyCode,
      resumeSignIn,
      retryFirstSync,
      confirmReplace,
      cancelReplace,
      signOut,
      deleteAccount,
      retryDeletion,
      subscribeApplied,
    ],
  );

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAccount(): AccountValue {
  return useContext(AccountContext);
}

/** The sync engine's status, kept current; "idle" when there is no engine. */
// eslint-disable-next-line react-refresh/only-export-components
export function useSyncStatus(): SyncStatus {
  const { engine } = useAccount();
  const subscribe = useCallback((listener: () => void) => (engine === null ? NO_SUBSCRIBE() : engine.subscribe(listener)), [engine]);
  const snapshot = useCallback(() => (engine === null ? IDLE : engine.status()), [engine]);
  return useSyncExternalStore(subscribe, snapshot);
}
