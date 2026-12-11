// App-wide state: the learner profiles, the active learner and the niqqud setting.
// Data lives in IndexedDB (src/data/db.ts); this provider keeps the UI in step with it.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  addLearner as dbAddLearner,
  ensureDefaultLearner,
  getSetting,
  listLearners,
  renameLearner as dbRenameLearner,
  setSetting,
} from '../data/db';
import type { Learner } from '../domain/types';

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
};

const AppStateContext = createContext<AppStateValue>(FALLBACK);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [learners, setLearners] = useState<Learner[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showNiqqud, setShowNiqqudState] = useState(true);
  const [version, setVersion] = useState(0);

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
      setLearners(all);
      setActiveId(all.some((l) => l.id === storedId) ? storedId : fallback.id);
      setShowNiqqudState(storedNiqqud !== false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const reloadLearners = useCallback(async () => {
    const all = await listLearners();
    setLearners(all);
    setVersion((v) => v + 1);
  }, []);

  const switchLearner = useCallback(async (id: string) => {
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
    }),
    [learners, activeId, switchLearner, addLearner, renameLearner, showNiqqud, setShowNiqqud, refresh, version],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAppState(): AppStateValue {
  return useContext(AppStateContext);
}
