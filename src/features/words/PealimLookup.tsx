// Look up words on Pealim: the learner types English or Hebrew words, sees Pealim's matches
// for each, ticks the variations they want and adds them to their list. Only the words typed
// here are sent (one at a time, through the API); saving goes through the same
// toTsv -> parseImport -> planImport -> saveImport path as pasted text.
//
// The state lives in `usePealimLookup`, called by ImportPage, so typed text and results
// survive a visit to the other tab (a tab panel renders nothing while hidden).

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Link } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { ProgressBar } from '../../components/ProgressBar';
import { useHebrewKeyboard } from '../../components/useHebrewKeyboard';
import { useUnsavedGuard } from '../../components/useUnsavedGuard';
import { api, ApiError } from '../../data/apiClient';
import { planImport, saveImport } from '../../data/importWords';
import type { PealimEntry, PealimResult } from '../../domain/api';
import { parseImport } from '../../domain/importParse';
import { useBusy } from '../../state/appUpdate';
import { isHebrewQuery, normalizeQuery, toTsv } from '../../domain/pealim';
import { formatRoot, parseRoot } from '../../domain/roots';
import './words.css';

/** Most words looked up in one go. */
export const MAX_LOOKUP_WORDS = 20;
/**
 * Time between two requests to the API: at least LOOKUP_GAP_MS, plus a random part up to
 * LOOKUP_GAP_SPREAD_MS. The server lets one request a second through for everyone together. With a
 * fixed gap of one second, one learner's list could take every turn until it ends; the random part
 * leaves turns free for anyone else looking words up at the same time.
 */
export const LOOKUP_GAP_MS = 1000;
export const LOOKUP_GAP_SPREAD_MS = 2000;
/** How many times a word is tried again after a `too-many` answer. */
export const MAX_RETRIES = 3;
/** Seconds to wait after `too-many` when the answer names no time. */
const DEFAULT_WAIT_SECONDS = 5;
/** A `too-many` that asks for longer than this many seconds means the daily allowance is used up. */
const DAILY_LIMIT_SECONDS = 60;
/**
 * After the first `too-many` of a run, words are spaced a random 2 to 3 seconds apart, and each wait
 * gets a random 0 to 1 second more, so two learners looking up lists at once do not keep colliding
 * on the server's one request a second.
 */
export const SLOW_GAP_MS = 2000;
export const SLOW_GAP_SPREAD_MS = 1000;
export const WAIT_SPREAD_SECONDS = 1;

/** The random source of the pacing (0 up to 1); tests replace `next`. */
// eslint-disable-next-line react-refresh/only-export-components
export const lookupRandom = { next: (): number => Math.random() };

const DAILY_LIMIT_MESSAGE =
  'You have looked up as many words as one account can today. Try again tomorrow.';

const OTHER_WAYS =
  'You can also paste from Pealim on the Paste or file tab, or use the script described in docs/IMPORT.md.';

export interface LookupWord {
  /** Same word, same key: the normalised search. */
  key: string;
  /** As typed, shown on screen. */
  word: string;
}

/** What counts as using a control. The button that was pressed is disabled while it works, so it does not. */
const CONTROLS = 'a, button:enabled, input, select, textarea, summary, label';
const USES = ['click', 'focusin', 'input'] as const;

/**
 * Moves focus to the result of slow work, unless the learner went on to something else meanwhile.
 * Call `start` in the click handler that starts the work. When the result is on screen, `arrive`
 * says whether to move focus, at most once per start.
 *
 * It records what the learner does, because the place of focus does not tell. Safari gives a
 * clicked button, checkbox or link no focus and puts it on <main>, and so does a double click on a
 * button that becomes disabled in Chrome. Focus on <main> can then mean "still waiting" as well as
 * "just ticked a box".
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useFocusFollow(): { start(): void; arrive(): boolean } {
  /** The work awaited, or null when there is none. */
  const work = useRef<{ movedOn: boolean; forget(): void } | null>(null);
  useEffect(() => () => work.current?.forget(), []);

  const start = useCallback(() => {
    work.current?.forget();
    const onUse = (e: Event) => {
      if (e.target instanceof Element && e.target.closest(CONTROLS)) mine.movedOn = true;
    };
    const mine = {
      movedOn: false,
      forget() {
        for (const type of USES) window.removeEventListener(type, onUse, true);
        work.current = null;
      },
    };
    // Capture, on window: a tap on the keyboard is stopped there, before it reaches document.
    // The click that starts the work is already past that phase, so it does not count.
    for (const type of USES) window.addEventListener(type, onUse, true);
    work.current = mine;
  }, []);

  const arrive = useCallback(() => {
    const done = work.current;
    done?.forget();
    // Focus on <body> after moving on: the control the learner used is gone, for example with the preview.
    return done !== null && (!done.movedOn || document.activeElement === document.body);
  }, []);

  return { start, arrive };
}

/** Splits the box into words at commas and new lines, drops blanks and repeats (by normalised text). */
// eslint-disable-next-line react-refresh/only-export-components
export function parseLookupWords(text: string): LookupWord[] {
  const seen = new Set<string>();
  const words: LookupWord[] = [];
  for (const part of text.split(/[,\n]/)) {
    const word = part.replace(/\s+/g, ' ').trim();
    if (word === '') continue;
    const key = normalizeQuery(word);
    if (key === '' || seen.has(key)) continue;
    seen.add(key);
    words.push({ key, word });
  }
  return words;
}

export type ItemState = 'pending' | 'loading' | 'waiting' | 'done' | 'failed';

export interface LookupItem extends LookupWord {
  state: ItemState;
  result?: PealimResult;
  /** Why the word failed (state `failed`). */
  failure?: string;
  /** Seconds to wait before the next try (state `waiting`). */
  waitSeconds?: number;
  /** Kept from an earlier lookup for its unsaved ticks; progress counts only the current lookup. */
  earlier?: boolean;
}

function wordsLabel(n: number): string {
  return n === 1 ? '1 word' : `${n.toLocaleString('en-US')} words`;
}

function errorText(err: unknown): string {
  return err instanceof Error && err.message !== '' ? err.message : String(err);
}

/** Why a lookup stopped; the three of R3 plus a server that has no lookup set up. */
function stopReason(code: string): string | null {
  switch (code) {
    case 'pealim-refused':
      return 'Pealim refused the request, so the lookup stopped. Retry later.';
    case 'offline':
      return 'You are offline, so the lookup stopped. Retry when you are back online.';
    case 'signed-out':
      return 'You are signed out, so the lookup stopped. Sign in again, then retry.';
    case 'not-configured':
      return 'Word lookup is not set up on this server, so the lookup stopped.';
    default:
      return null;
  }
}

function failureReason(code: string): string {
  switch (code) {
    case 'too-many':
      return 'Pealim is busy right now. Retry in a little while.';
    case 'pealim-failed':
      return 'Pealim did not answer properly. Retry in a little while.';
    case 'bad-request':
      return 'Pealim could not search for this text.';
    default:
      return 'Something went wrong on the server. Retry in a little while.';
  }
}

const entryKey = (wordKey: string, kind: 'm' | 'o', index: number) => `${wordKey}|${kind}|${index}`;

interface EntryRef {
  key: string;
  /** The key of the word whose search found this entry. */
  word: string;
  entry: PealimEntry;
}

const spellingOf = (entry: PealimEntry) => entry.hebrew.normalize('NFC');

function entriesOf(item: LookupItem): { matches: EntryRef[]; others: EntryRef[] } {
  const result = item.result;
  if (!result) return { matches: [], others: [] };
  return {
    matches: result.matches.map((entry, i) => ({ key: entryKey(item.key, 'm', i), word: item.key, entry })),
    others: result.others.map((entry, i) => ({ key: entryKey(item.key, 'o', i), word: item.key, entry })),
  };
}

/** The wait between requests; a stop wakes it early. */
function pause(token: RunToken, ms: number): Promise<void> {
  if (ms <= 0 || token.stopped) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      token.wake = undefined;
      resolve();
    }
    token.wake = done;
  });
}

interface RunToken {
  stopped: boolean;
  wake?: () => void;
}

interface OwnedSet {
  learnerId: string;
  keys: ReadonlySet<string>;
}

export interface RunHandlers {
  patch(key: string, change: Partial<LookupItem>): void;
  found(key: string, result: PealimResult): void;
  /** The run ends early; the words after the current one stay `pending`. */
  stopped(message: string): void;
}

/**
 * Looks the words up one after another: a second apart, waiting as told after `too-many` (at most
 * MAX_RETRIES tries again), and slower for the rest of the run after the first `too-many`.
 * `last.at` is the time of the previous request.
 */
// eslint-disable-next-line react-refresh/only-export-components
export async function runLookups(
  todo: LookupWord[],
  token: RunToken,
  handlers: RunHandlers,
  options: { lookUp?: (word: string) => Promise<PealimResult>; last?: { at: number } } = {},
): Promise<void> {
  const lookUpWord = options.lookUp ?? ((word: string) => api.lookUpPealim(word));
  const last = options.last ?? { at: 0 };
  let slow = false;
  for (const { key, word } of todo) {
    let attempt = 0;
    // The try that follows the wait Pealim asked for needs no further gap: `waitedFor` is its number.
    let waitedFor = -1;
    for (;;) {
      const gap = slow ? SLOW_GAP_MS + lookupRandom.next() * SLOW_GAP_SPREAD_MS : LOOKUP_GAP_MS + lookupRandom.next() * LOOKUP_GAP_SPREAD_MS;
      if (waitedFor !== attempt) await pause(token, last.at + gap - Date.now());
      if (token.stopped) {
        handlers.patch(key, { state: 'pending' });
        return;
      }
      handlers.patch(key, { state: 'loading' });
      last.at = Date.now();
      try {
        handlers.found(key, await lookUpWord(word));
        break;
      } catch (err) {
        const code = err instanceof ApiError ? err.code : 'server-error';
        if (code === 'too-many') {
          slow = true;
          const asked = err instanceof ApiError ? err.retryAfterSeconds : undefined;
          if (asked !== undefined && asked > DAILY_LIMIT_SECONDS) {
            handlers.patch(key, { state: 'pending' });
            handlers.stopped(DAILY_LIMIT_MESSAGE);
            return;
          }
          if (attempt < MAX_RETRIES) {
            attempt += 1;
            const seconds = (asked ?? DEFAULT_WAIT_SECONDS) + lookupRandom.next() * WAIT_SPREAD_SECONDS;
            handlers.patch(key, { state: 'waiting', waitSeconds: Math.ceil(seconds) });
            await pause(token, seconds * 1000);
            if (token.stopped) {
              handlers.patch(key, { state: 'pending' });
              return;
            }
            waitedFor = attempt;
            continue;
          }
        }
        const reason = stopReason(code);
        if (reason !== null) {
          handlers.patch(key, { state: 'failed', failure: reason });
          handlers.stopped(reason);
          return;
        }
        handlers.patch(key, { state: 'failed', failure: failureReason(code) });
        break;
      }
    }
  }
}

/** What a ticked entry remembers: its spelling (one word per spelling) and the word that found it. */
interface Tick {
  spelling: string;
  word: string;
}

export interface PealimLookupState {
  /** The text of the lookup box. */
  query: string;
  setQuery(text: string): void;
  queryError: string | null;
  items: LookupItem[];
  running: boolean;
  /** Stop was pressed and the request in flight has not ended yet. */
  stopping: boolean;
  /** Why the run stopped, if it did. */
  stopMessage: string | null;
  ticked: ReadonlyMap<string, Tick>;
  owned: ReadonlySet<string>;
  /** Entries that cannot be ticked because another entry with the same spelling is ticked. */
  blocked: ReadonlySet<string>;
  chosenCount: number;
  saving: boolean;
  saveError: string | null;
  added: number | null;
  lookUp(): void;
  retryRest(): void;
  stop(): void;
  toggle(ref: EntryRef, checked: boolean): void;
  add(): void;
  /** Render in the page: the "Leave without saving?" box. */
  guard: ReactNode;
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePealimLookup(options: {
  learnerId: string | undefined;
  /** Changes when data changes elsewhere (AppState `version`); ownership is read again. */
  version: number;
  refresh: () => void;
}): PealimLookupState {
  const { learnerId, version, refresh } = options;
  const [query, setQueryState] = useState('');
  const [queryError, setQueryError] = useState<string | null>(null);
  const [items, setItems] = useState<LookupItem[]>([]);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopMessage, setStopMessage] = useState<string | null>(null);
  const [ticked, setTicked] = useState<ReadonlyMap<string, Tick>>(new Map());
  const [ownedSet, setOwnedSet] = useState<OwnedSet | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [added, setAdded] = useState<number | null>(null);

  const tokenRef = useRef<RunToken | null>(null);
  const lastRequestRef = useRef({ at: 0 });
  const learnerRef = useRef(learnerId);
  useLayoutEffect(() => {
    learnerRef.current = learnerId;
  }, [learnerId]);

  // What the last add did belongs to the learner who did it.
  const [outcomeOf, setOutcomeOf] = useState(learnerId);
  if (outcomeOf !== learnerId) {
    setOutcomeOf(learnerId);
    setAdded(null);
    setSaveError(null);
  }

  // Leaving the page ends a running lookup.
  useEffect(
    () => () => {
      const token = tokenRef.current;
      if (token) {
        token.stopped = true;
        token.wake?.();
      }
    },
    [],
  );

  // Entries this learner already has, read again when the learner, the found entries or the data change.
  const doneKeys = items
    .filter((item) => item.state === 'done')
    .map((item) => item.key)
    .join('\n');
  useEffect(() => {
    if (learnerId === undefined) return undefined;
    let cancelled = false;
    const refs = items.flatMap((item) => {
      const { matches, others } = entriesOf(item);
      return [...matches, ...others];
    });
    void (async () => {
      const own = new Set<string>();
      for (const ref of refs) {
        const parsed = parseImport(toTsv([ref.entry]));
        const [row] = await planImport(learnerId, parsed.rows, { distinguishNiqqud: true });
        if (row?.status === 'duplicate') own.add(ref.key);
      }
      if (!cancelled) setOwnedSet({ learnerId, keys: own });
    })().catch(() => {
      if (!cancelled) setOwnedSet(null);
    });
    return () => {
      cancelled = true;
    };
    // `items` changes on every progress step; only the set of found words matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [learnerId, version, doneKeys]);

  const owned: ReadonlySet<string> = ownedSet && ownedSet.learnerId === learnerId ? ownedSet.keys : new Set();

  // What "Add" saves: ticked entries the learner does not have. One word per spelling is kept by
  // not letting a second entry of a spelling be ticked (`blocked`), so nothing ticked is left out.
  const chosen: EntryRef[] = [];
  const blocked = new Set<string>();
  {
    const all = items.flatMap((item) => {
      const { matches, others } = entriesOf(item);
      return [...matches, ...others];
    });
    const spellings = new Set<string>();
    for (const ref of all) {
      if (ticked.has(ref.key) && !owned.has(ref.key) && !spellings.has(spellingOf(ref.entry))) {
        spellings.add(spellingOf(ref.entry));
        chosen.push(ref);
      }
    }
    for (const ref of all) {
      if (!ticked.has(ref.key) && !owned.has(ref.key) && spellings.has(spellingOf(ref.entry))) blocked.add(ref.key);
    }
  }
  const { guard } = useUnsavedGuard(chosen.length > 0);
  // Words typed in the box and a running save: an update waits until they are looked up, added or cleared.
  useBusy('lookup-query', query.trim() !== '' || saving);

  const patch = useCallback((key: string, change: Partial<LookupItem>) => {
    setItems((prev) => prev.map((item) => (item.key === key ? { ...item, ...change } : item)));
  }, []);

  const run = useCallback(
    async (todo: LookupWord[]) => {
      const token: RunToken = { stopped: false };
      tokenRef.current = token;
      setRunning(true);
      setStopMessage(null);
      try {
        await runLookups(
          todo,
          token,
          {
            patch,
            found(key, result) {
              patch(key, { state: 'done', result });
              const best = result.matches[0];
              if (!best) return;
              // The best match is ticked, unless a ticked entry already has its spelling.
              setTicked((prev) => {
                const spelling = spellingOf(best);
                if (Array.from(prev.values()).some((t) => t.spelling === spelling)) return prev;
                return new Map(prev).set(entryKey(key, 'm', 0), { spelling, word: key });
              });
            },
            stopped: setStopMessage,
          },
          { last: lastRequestRef.current },
        );
      } finally {
        if (tokenRef.current === token) tokenRef.current = null;
        setRunning(false);
        setStopping(false);
      }
    },
    [patch],
  );

  function lookUp() {
    if (running || saving) return;
    const words = parseLookupWords(query);
    if (words.length === 0) {
      setQueryError('Type a word or phrase to look up.');
      return;
    }
    if (words.length > MAX_LOOKUP_WORDS) {
      setQueryError(`Look up at most ${MAX_LOOKUP_WORDS} words at a time. You typed ${words.length}.`);
      return;
    }
    setQueryError(null);
    setAdded(null);
    setSaveError(null);
    // Earlier words with unsaved ticks stay above the new results; the other earlier words go,
    // except those typed again, which keep what was found.
    const typed = new Set(words.map((w) => w.key));
    const held = items
      .filter((item) => !typed.has(item.key) && chosen.some((ref) => ref.word === item.key))
      .map((item) => ({ ...item, earlier: true }));
    const found = new Map(
      items.filter((item) => item.state === 'done').map((item) => [item.key, { ...item, earlier: false }]),
    );
    const fresh: LookupItem[] = words.map((w) => found.get(w.key) ?? { ...w, state: 'pending' });
    const next = [...held, ...fresh];
    const kept = new Set(next.map((item) => item.key));
    setItems(next);
    setTicked((prev) => new Map(Array.from(prev).filter(([, tick]) => kept.has(tick.word))));
    void run(fresh.filter((item) => item.state === 'pending'));
  }

  function retryRest() {
    if (running) return;
    const todo = items.filter((item) => item.state === 'pending' || item.state === 'failed');
    if (todo.length === 0) return;
    setItems((prev) =>
      prev.map((item) => (item.state === 'failed' ? { key: item.key, word: item.word, state: 'pending' } : item)),
    );
    void run(todo.map(({ key, word }) => ({ key, word })));
  }

  function stop() {
    const token = tokenRef.current;
    if (!token) return;
    setStopping(true);
    token.stopped = true;
    token.wake?.();
  }

  function toggle(ref: EntryRef, checked: boolean) {
    setTicked((prev) => {
      const next = new Map(prev);
      if (checked) next.set(ref.key, { spelling: spellingOf(ref.entry), word: ref.word });
      else next.delete(ref.key);
      return next;
    });
  }

  function setQuery(text: string) {
    setQueryState(text);
    setQueryError(null);
  }

  async function add() {
    if (learnerId === undefined || chosen.length === 0 || saving) return;
    const forLearner = learnerId;
    const savedKeys = chosen.map((ref) => ref.key);
    setSaving(true);
    setSaveError(null);
    setAdded(null);
    try {
      const parsed = parseImport(toTsv(chosen.map((ref) => ref.entry)));
      const rows = await planImport(forLearner, parsed.rows, { distinguishNiqqud: true });
      const result = await saveImport(forLearner, rows, 'Pealim', { distinguishNiqqud: true });
      refresh();
      if (learnerRef.current !== forLearner) return;
      // Only the ticks this save used; entries ticked meanwhile stay.
      setTicked((prev) => new Map(Array.from(prev).filter(([key]) => !savedKeys.includes(key))));
      setAdded(result.added);
    } catch (err) {
      if (learnerRef.current !== forLearner) return;
      setSaveError(`Could not add the words: ${errorText(err)}. No words were added; your choices are kept.`);
    } finally {
      setSaving(false);
    }
  }

  return {
    query,
    setQuery,
    queryError,
    items,
    running,
    stopping,
    stopMessage,
    ticked,
    owned,
    blocked,
    chosenCount: chosen.length,
    saving,
    saveError,
    added,
    lookUp,
    retryRest,
    stop,
    toggle,
    add: () => void add(),
    guard,
  };
}

/** A typed word: Hebrew goes through HebrewText, anything else is plain text. */
function WordText({ word }: { word: string }) {
  return isHebrewQuery(word) ? <HebrewText text={word} /> : <>{word}</>;
}

/** The status line; `items` are the words of the current lookup. */
function summary(items: LookupItem[], running: boolean, stopping: boolean): ReactNode {
  const total = items.length;
  if (total === 0) return '';
  if (running && stopping) return 'Stopping after the current word…';
  const done = items.filter((item) => item.state === 'done').length;
  // Between two requests the next word is still `pending`: it is the one being looked up.
  let current = items.findIndex((item) => item.state === 'loading' || item.state === 'waiting');
  if (current < 0 && running) current = items.findIndex((item) => item.state === 'pending');
  const item = items[current];
  if (running && item) {
    if (item.state === 'waiting') {
      return (
        <>
          Pealim asked us to wait. Trying <WordText word={item.word} /> again in {item.waitSeconds ?? DEFAULT_WAIT_SECONDS}{' '}
          seconds ({done} of {total} done).
        </>
      );
    }
    return (
      <>
        Looking up {current + 1} of {total}: <WordText word={item.word} />
      </>
    );
  }
  const withMatches = items.filter((i) => i.state === 'done' && (i.result?.matches.length ?? 0) > 0).length;
  const left = items.filter((i) => i.state === 'pending' || i.state === 'failed').length;
  const base = `Looked up ${done} of ${total} ${total === 1 ? 'word' : 'words'}; ${withMatches} with matches.`;
  return left > 0 ? `${base} ${left} not looked up yet.` : base;
}

function EntryItem({
  entryRef,
  ticked,
  owned,
  blocked,
  onToggle,
}: {
  entryRef: EntryRef;
  ticked: boolean;
  owned: boolean;
  blocked: boolean;
  onToggle: (ref: EntryRef, checked: boolean) => void;
}) {
  const { entry } = entryRef;
  const base = useId();
  const hebrewId = `${base}-he`;
  const meaningId = `${base}-en`;
  const noteId = `${base}-note`;
  const root = entry.root === '' ? null : parseRoot(entry.root);
  const body = (
    <>
      <span className="lookup-line">
        <span id={hebrewId} className="lookup-hebrew">
          <HebrewText text={entry.hebrew} />
        </span>
        {entry.transliteration !== '' && (
          <span className="lookup-translit" dir="ltr">
            {entry.transliteration}
          </span>
        )}
      </span>
      <span id={meaningId} className="lookup-meaning">
        {entry.meaning}
      </span>
      <span className="lookup-meta">
        {entry.partOfSpeech !== '' && <span>{entry.partOfSpeech}</span>}
        {entry.root !== '' && (
          <span>
            Root <HebrewText text={root === null ? entry.root : formatRoot(root)} />
          </span>
        )}
      </span>
      {blocked && (
        <span id={noteId} className="lookup-note">
          Same spelling as a ticked word
        </span>
      )}
    </>
  );
  return (
    <li className={owned ? 'lookup-entry lookup-owned' : 'lookup-entry'}>
      {owned ? (
        <>
          <span className="lookup-owned-label">Already have</span>
          <div className="lookup-body">{body}</div>
        </>
      ) : (
        <>
          <input
            id={base}
            type="checkbox"
            aria-labelledby={`${hebrewId} ${meaningId}`}
            aria-describedby={blocked ? noteId : undefined}
            checked={ticked}
            disabled={blocked}
            onChange={(e) => onToggle(entryRef, e.target.checked)}
          />
          <label htmlFor={base} className="lookup-body">
            {body}
          </label>
        </>
      )}
    </li>
  );
}

export function PealimLookup({
  lookup,
  openPaste,
  learnerReady,
  addedLinkRef,
}: {
  lookup: PealimLookupState;
  /** Switches to the Paste or file tab and moves focus to its box. */
  openPaste: () => void;
  learnerReady: boolean;
  addedLinkRef: RefObject<HTMLAnchorElement | null>;
}) {
  const { query, queryError, items, running, stopping, stopMessage, ticked, owned, blocked, chosenCount, saving, saveError, added } =
    lookup;
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const addRef = useRef<HTMLButtonElement>(null);
  const queryRef = useRef<HTMLTextAreaElement>(null);
  const keyboard = useHebrewKeyboard({
    fieldRef: queryRef,
    value: query,
    onChange: lookup.setQuery,
    label: 'Words to look up',
    multiline: true,
  });
  const statusRef = useRef<HTMLParagraphElement>(null);
  const { start, arrive } = useFocusFollow();

  // Only an Add pressed in this panel moves focus: opening the tab again after an earlier add or
  // failure has no start, so focus stays on the tab.
  useLayoutEffect(() => {
    if (saveError !== null && arrive()) addRef.current?.focus();
  }, [saveError, arrive]);
  useLayoutEffect(() => {
    if (added !== null && arrive()) addedLinkRef.current?.focus();
  }, [added, addedLinkRef, arrive]);

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    lookup.lookUp();
  }

  const current = items.filter((item) => !item.earlier);
  const done = current.filter((item) => item.state === 'done').length;
  const rest = items.filter((item) => item.state === 'pending' || item.state === 'failed').length;
  const failed = items.some((item) => item.state === 'failed');
  const status = summary(current, running, stopping);

  return (
    <div className="lookup">
      <h2>Look up words on Pealim</h2>
      <p>
        Type English or Hebrew words, one phrase each, separated by commas or new lines (up to {MAX_LOOKUP_WORDS}).
        Only the words you look up are sent to Pealim, through Shoresh.
      </p>

      <div className="field">
        <label htmlFor={inputId}>Words to look up</label>
        <div className="kb-row">
          <textarea
            id={inputId}
            ref={queryRef}
            inputMode={keyboard.inputMode}
            dir="auto"
            rows={3}
            value={query}
            aria-invalid={queryError !== null || undefined}
            aria-describedby={queryError !== null ? errorId : undefined}
            onChange={(e) => lookup.setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {keyboard.toggle}
        </div>
        {keyboard.panel}
        {queryError !== null && (
          <p id={errorId} className="error" role="alert">
            {queryError}
          </p>
        )}
      </div>

      <div className="actions">
        <button
          type="button"
          className="primary"
          onClick={lookup.lookUp}
          disabled={running || saving || !learnerReady}
        >
          Look up
        </button>
        {running && (
          <button
            type="button"
            disabled={stopping}
            onClick={() => {
              lookup.stop();
              // At once: this button goes when the run ends, and by then the learner may be elsewhere.
              statusRef.current?.focus();
            }}
          >
            {stopping ? 'Stopping…' : 'Stop'}
          </button>
        )}
        {!running && rest > 0 && (
          <button
            type="button"
            onClick={() => {
              lookup.retryRest();
              statusRef.current?.focus();
            }}
          >
            {`Look up the rest (${rest})`}
          </button>
        )}
      </div>

      {items.length > 0 && (
        <div className="lookup-progress">
          {(running || rest > 0) && <ProgressBar label="Lookup progress" value={done} max={current.length} />}
          <p className="count" role="status" tabIndex={-1} ref={statusRef}>
            {status}
          </p>
        </div>
      )}

      {(stopMessage !== null || failed) && (
        <p className="error" role="alert">
          {stopMessage ?? 'Some words could not be looked up.'} {OTHER_WAYS}{' '}
          <button type="button" onClick={openPaste}>
            Open Paste or file
          </button>
        </p>
      )}

      {added !== null && (
        <p className="notice import-done" role="status">
          Added {wordsLabel(added)}. <Link to="/">Go to words</Link>{' '}
          <Link to="/review" ref={addedLinkRef}>
            Start review
          </Link>
        </p>
      )}

      {items.map((item, index) => {
        const { matches, others } = entriesOf(item);
        const headingId = `${inputId}-word${index}`;
        const list = (refs: EntryRef[]) => (
          <ul className="lookup-list">
            {refs.map((ref) => (
              <EntryItem
                key={ref.key}
                entryRef={ref}
                ticked={ticked.has(ref.key) && !owned.has(ref.key)}
                owned={owned.has(ref.key)}
                blocked={blocked.has(ref.key)}
                onToggle={lookup.toggle}
              />
            ))}
          </ul>
        );
        return (
          <section key={item.key} className="lookup-word" aria-labelledby={headingId}>
            <h3 id={headingId}>
              <WordText word={item.word} />
            </h3>
            {item.state === 'pending' && <p className="count">Not looked up yet.</p>}
            {item.state === 'loading' && <p className="count">Looking up…</p>}
            {item.state === 'waiting' && <p className="count">Waiting for Pealim, then trying again…</p>}
            {item.state === 'failed' && <p className="error">Could not look up this word. {item.failure}</p>}
            {item.state === 'done' && matches.length === 0 && (
              <p className="count">No match for this word on Pealim.</p>
            )}
            {matches.length > 0 && list(matches)}
            {others.length > 0 && (
              <>
                <h4>Other results</h4>
                {list(others)}
              </>
            )}
          </section>
        );
      })}

      {items.some((item) => item.state === 'done') && (
        <div className="import-submit">
          {saveError !== null && (
            <p className="error" role="alert">
              {saveError}
            </p>
          )}
          <button
            ref={addRef}
            type="button"
            className="primary"
            onClick={() => {
              start();
              lookup.add();
            }}
            disabled={saving || chosenCount === 0}
          >
            {saving ? 'Adding…' : chosenCount === 0 ? 'Add words' : `Add ${wordsLabel(chosenCount)}`}
          </button>
        </div>
      )}
    </div>
  );
}
