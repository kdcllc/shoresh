// Checking built words on Pealim: one request per word and a second one only for a word with no
// match, through `runLookups` (so the spacing between requests holds). Results live in memory only.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PealimResult } from '../../domain/api';
import { useBusy } from '../../state/appUpdate';
import { runLookups, type LookupWord } from '../words/PealimLookup';

/** A word to check: its searches in order and a test for an answer that holds it. */
export interface CheckItem {
  id: string;
  /** One or two searches; the second is tried only when the first finds nothing. */
  queries: string[];
  matched(result: PealimResult): boolean;
}

export interface CheckState {
  state: 'loading' | 'waiting' | 'done' | 'failed';
  /** One answer per search made. */
  results: PealimResult[];
  failure?: string;
  waitSeconds?: number;
}

interface RunInfo {
  token: { stopped: boolean; wake?: () => void };
  /** Set when the root or the facts changed: nothing from this run is kept. */
  dead: boolean;
  key: string;
}

const SPLIT = '|';
const idOf = (key: string): string => key.slice(0, key.lastIndexOf(SPLIT));
const indexOf = (key: string): number => Number(key.slice(key.lastIndexOf(SPLIT) + 1));

/**
 * @param resetKey Identifies the root and the facts; when it changes a run stops, its late answers are dropped and the checks go.
 */
export function useWordCheck(resetKey: string) {
  const [store, setStore] = useState<{ key: string; checks: Record<string, CheckState> }>({ key: resetKey, checks: {} });
  const [runningKey, setRunningKey] = useState<string | null>(null);
  const running = runningKey === resetKey;
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [stopState, setStopState] = useState<{ key: string; message: string } | null>(null);
  const runRef = useRef<RunInfo | null>(null);
  const keyRef = useRef(resetKey);
  // A new root or new facts end the old run and empty the store, so coming back to an old key finds nothing.
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setStore({ key: resetKey, checks: {} });
    setRunningKey(null);
    setProgress({ done: 0, total: 0 });
    setStopState(null);
  }
  const lastRef = useRef({ at: 0 });
  const stopMessage = stopState?.key === resetKey ? stopState.message : null;
  const checks = store.key === resetKey ? store.checks : EMPTY;

  useBusy('build-check', running);

  useEffect(() => {
    keyRef.current = resetKey;
    const run = runRef.current;
    if (run && run.key !== resetKey) {
      run.dead = true;
      run.token.stopped = true;
      run.token.wake?.();
    }
  }, [resetKey]);

  useEffect(
    () => () => {
      const run = runRef.current;
      if (run) {
        run.dead = true;
        run.token.stopped = true;
        run.token.wake?.();
      }
    },
    [],
  );

  const check = useCallback(async (items: CheckItem[]) => {
    if ((runRef.current && !runRef.current.dead) || items.length === 0) return;
    const run: RunInfo = { token: { stopped: false }, dead: false, key: keyRef.current };
    runRef.current = run;
    const update = (id: string, change: (old: CheckState | undefined) => CheckState | undefined) => {
      if (run.dead) return;
      setStore((prev) => {
        const checks = prev.key === run.key ? { ...prev.checks } : {};
        const next = change(checks[id]);
        if (next) checks[id] = next;
        else delete checks[id];
        return { key: run.key, checks };
      });
    };
    const local = new Map<string, { item: CheckItem; matched: boolean; ok: boolean; count: number }>(
      items.map((item) => [item.id, { item, matched: false, ok: true, count: 0 }]),
    );
    /** A word is complete when it matched, has no second search, or both searches are answered. */
    const complete = (id: string): boolean => {
      const e = local.get(id);
      return !e || e.matched || !e.item.queries[1] || e.count >= 2;
    };
    let done = 0;
    let stopped = false;
    setRunningKey(run.key);
    setStopState(null);
    setProgress({ done: 0, total: items.length });
    const bump = () => {
      done += 1;
      const now = done;
      if (!run.dead) setProgress((p) => ({ ...p, done: now }));
    };
    const handlers = {
      patch(key: string, change: { state?: string; failure?: string; waitSeconds?: number }) {
        const id = idOf(key);
        if (change.state === 'pending') {
          update(id, (old) => (old && old.results.length > 0 && complete(id) ? { ...old, state: 'done' } : undefined));
        } else if (change.state === 'loading' || change.state === 'waiting' || change.state === 'failed') {
          const state = change.state;
          update(id, (old) => ({ ...(old ?? { results: [] }), state, failure: change.failure, waitSeconds: change.waitSeconds }));
          if (state === 'failed') {
            const entry = local.get(id);
            if (entry) entry.ok = false;
            if (indexOf(key) === 0) bump();
          }
        }
      },
      found(key: string, result: PealimResult) {
        const id = idOf(key);
        const entry = local.get(id);
        if (entry) {
          entry.count += 1;
          if (entry.item.matched(result)) entry.matched = true;
        }
        const state = complete(id) ? 'done' : 'loading';
        update(id, (old) => ({ state, results: [...(old?.results ?? []), result] }));
        if (indexOf(key) === 0) bump();
      },
      stopped(message: string) {
        stopped = true;
        if (!run.dead) setStopState({ key: run.key, message });
      },
    };
    try {
      const first: LookupWord[] = items.map((item) => ({ key: `${item.id}${SPLIT}0`, word: item.queries[0] ?? '' }));
      await runLookups(first, run.token, handlers, { last: lastRef.current });
      if (!run.token.stopped && !stopped) {
        const second: LookupWord[] = [];
        for (const { item, matched, ok } of local.values()) {
          const query = item.queries[1];
          if (ok && !matched && query) second.push({ key: `${item.id}${SPLIT}1`, word: query });
        }
        if (second.length > 0) await runLookups(second, run.token, handlers, { last: lastRef.current });
      }
    } finally {
      // A word whose second search never came counts as not checked.
      for (const [id, { ok }] of local) if (ok && !complete(id)) update(id, () => undefined);
      if (runRef.current === run) {
        runRef.current = null;
        setRunningKey(null);
      }
    }
  }, []);

  const stop = useCallback(() => {
    const run = runRef.current;
    if (!run) return;
    run.token.stopped = true;
    run.token.wake?.();
  }, []);

  return { checks, running, progress, stopMessage, check, stop };
}

const EMPTY: Record<string, CheckState> = Object.freeze({});
