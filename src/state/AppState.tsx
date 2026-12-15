// App-wide state: the learner profiles, the active learner and the niqqud setting.
// Data lives in IndexedDB (src/data/db.ts); this provider keeps the UI in step with it.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  addLearner as dbAddLearner,
  ensureDefaultLearner,
  getSetting,
  listLearners,
  renameLearner as dbRenameLearner,
  setSetting,
} from '../data/db';
import type { Learner } from '../domain/types';
import { useAccount } from './AccountState';

/** Settings keys used by the provider. */
const ACTIVE_LEARNER_KEY = 'activeLearnerId';
const SHOW_NIQQUD_KEY = 'showNiqqud';

export interface AppStateValue {
  /** The active learner; null until the provider has loaded. */
  learner: Learner | null;
  learners: Learner[];
  switchLearner(id: string): Promise<void>;
  addLearner(name: string): Promise<Learner>;
  renameLearner(id: string, name: string): Promise<void>;
  showNiqqud: boolean;
  setShowNiqqud(v: boolean): Promise<void>;
  /** Reloads the learner list and bumps `version`; call after changing data elsewhere. */
  refresh(): void;
  /** Increments whenever data changes through the provider, so pages can reload. */
  version: number;
  /**
   * Set when a sync moved the active learner (it was dropped, or put back under another name):
   * `n` rises each time, so a screen can tell the learner once. `firstSync` is true when that
   * sync was the one that added this device's words to the account.
   */
  learnerMoved: { n: number; name: string; renamed: boolean; firstSync: boolean } | null;
}

function missingProvider(): never {
  throw new Error('AppStateProvider is missing');
}

/** Used outside a provider (e.g. a component rendered on its own): niqqud shown, no learner. */
const FALLBACK: AppStateValue = {
  learner: null,
  learners: [],
  switchLearner: missingProvider,
  addLearner: missingProvider,
  renameLearner: missingProvider,
  showNiqqud: true,
  setShowNiqqud: missingProvider,
  refresh: missingProvider,
  version: 0,
  learnerMoved: null,
};

const AppStateContext = createContext<AppStateValue>(FALLBACK);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [learners, setLearners] = useState<Learner[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showNiqqud, setShowNiqqudState] = useState(true);
  const [version, setVersion] = useState(0);
  const [learnerMoved, setLearnerMoved] = useState<AppStateValue['learnerMoved']>(null);
  // The learner the person chose, which stays the active one whenever it exists; what is active now; its name.
  const wantedRef = useRef<string | null>(null);
  const activeRef = useRef<string | null>(null);
  const nameRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const fallback = await ensureDefaultLearner();
      const [all, storedId, storedNiqqud] = await Promise.all([
        listLearners(),
        getSetting<string | null>(ACTIVE_LEARNER_KEY, null),
        getSetting<boolean>(SHOW_NIQQUD_KEY, true),
      ]);
      if (cancelled) return;
      const first = all.some((l) => l.id === storedId) ? storedId : fallback.id;
      setLearners(all);
      wantedRef.current = first;
      activeRef.current = first;
      nameRef.current = all.find((l) => l.id === first)?.name ?? null;
      setActiveId(first);
      setShowNiqqudState(storedNiqqud !== false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * `fromSync` is given when rows came from the account, so a moved or renamed active learner is
   * announced; it resolves to true when they came with a finished first sync.
   */
  const reloadLearners = useCallback(async (fromSync?: Promise<boolean>) => {
    const all = await listLearners();
    setLearners(all);
    const wanted = wantedRef.current;
    const current = activeRef.current;
    let next = current;
    // The chosen learner is active again as soon as it exists; otherwise the first one stands in while it is gone.
    if (wanted !== null && all.some((l) => l.id === wanted)) next = wanted;
    else if (current !== null && !all.some((l) => l.id === current)) next = all[0]?.id ?? current;
    const name = all.find((l) => l.id === next)?.name ?? null;
    if (fromSync !== undefined && next !== null && name !== null && (next !== current || name !== nameRef.current)) {
      const renamed = next === current;
      void fromSync.then((firstSync) => setLearnerMoved((m) => ({ n: (m?.n ?? 0) + 1, name, renamed, firstSync })));
    }
    if (next !== current) {
      activeRef.current = next;
      setActiveId(next);
    }
    nameRef.current = name;
    setVersion((v) => v + 1);
  }, []);

  const switchLearner = useCallback(async (id: string) => {
    wantedRef.current = id;
    activeRef.current = id;
    setActiveId(id);
    setVersion((v) => v + 1);
    await setSetting(ACTIVE_LEARNER_KEY, id);
  }, []);

  const addLearner = useCallback(
    async (name: string) => {
      const learner = await dbAddLearner(name.trim());
      await reloadLearners();
      return learner;
    },
    [reloadLearners],
  );

  const renameLearner = useCallback(
    async (id: string, name: string) => {
      await dbRenameLearner(id, name.trim());
      await reloadLearners();
    },
    [reloadLearners],
  );

  const setShowNiqqud = useCallback(async (v: boolean) => {
    setShowNiqqudState(v);
    setVersion((n) => n + 1);
    await setSetting(SHOW_NIQQUD_KEY, v);
  }, []);

  const refresh = useCallback(() => {
    void reloadLearners();
  }, [reloadLearners]);

  // Rows pulled by a sync show up here, and only once nothing is in progress (the engine waits).
  const { subscribeApplied } = useAccount();
  useEffect(
    () =>
      subscribeApplied((firstSync) => {
        void reloadLearners(firstSync);
      }),
    [subscribeApplied, reloadLearners],
  );

  const value = useMemo<AppStateValue>(
    () => ({
      learner: learners.find((l) => l.id === activeId) ?? null,
      learners,
      switchLearner,
      addLearner,
      renameLearner,
      showNiqqud,
      setShowNiqqud,
      refresh,
      version,
      learnerMoved,
    }),
    [learners, activeId, switchLearner, addLearner, renameLearner, showNiqqud, setShowNiqqud, refresh, version, learnerMoved],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAppState(): AppStateValue {
  return useContext(AppStateContext);
}
