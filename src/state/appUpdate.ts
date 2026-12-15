// The running version, and how a new release takes over: the service worker is registered here
// (never by the build), the browser is asked now and then for a newer one, and when one takes
// control the page reloads once, at a moment `whenIdle` says nothing is in progress.

import { useId, useLayoutEffect } from 'react';
import { setBusy, whenIdle } from './busy';

export const APP_VERSION: string = __APP_VERSION__;
export const APP_BUILD: string = __APP_BUILD__;

/** "Version 0.2.0 (abc1234)". */
export const VERSION_TEXT = `Version ${APP_VERSION} (${APP_BUILD})`;

export const CHECK_THROTTLE_MS = 10 * 60 * 1000;
export const CHECK_INTERVAL_MS = 60 * 60 * 1000;
/** Set just before the reload; the next page reads it once to say it updated. */
export const UPDATED_KEY = 'shoresh.updated';

export type CheckResult = 'latest' | 'updating' | 'offline';

export interface UpdateEnv {
  /** `navigator.serviceWorker`, or undefined when the browser has none. */
  container: ServiceWorkerContainer | undefined;
  /** Registering happens in production builds only. */
  production: boolean;
  reload(): void;
  isOnline(): boolean;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined;
}

function liveEnv(): UpdateEnv {
  let storage: UpdateEnv['storage'];
  try {
    storage = window.sessionStorage;
  } catch {
    storage = undefined;
  }
  return {
    container: 'serviceWorker' in navigator ? navigator.serviceWorker : undefined,
    production: import.meta.env.PROD,
    reload: () => window.location.reload(),
    isOnline: () => navigator.onLine,
    storage,
  };
}

export interface AppUpdater {
  /** True when this browser can update the app by itself (it has service workers). */
  readonly supported: boolean;
  /** Registers the worker (production only), listens, and checks now; returns a function that stops it all. */
  start(): () => void;
  check(): Promise<CheckResult>;
}

export function createAppUpdater(env: UpdateEnv = liveEnv()): AppUpdater {
  const { container } = env;
  let lastCheck = Number.NEGATIVE_INFINITY;

  async function check(): Promise<CheckResult> {
    if (!container) return 'latest';
    lastCheck = Date.now();
    if (!env.isOnline()) return 'offline';
    try {
      const registration = await container.getRegistration();
      if (!registration) return 'latest';
      await registration.update();
      return registration.installing !== null || registration.waiting !== null ? 'updating' : 'latest';
    } catch {
      // The script could not be fetched: no connection to the server.
      return 'offline';
    }
  }

  function start(): () => void {
    if (!container) return () => undefined;

    // The very first install takes control of a page that had none: that is not an update.
    let hadController = container.controller !== null;
    let reloading = false;
    let cancelIdle: (() => void) | null = null;

    const onControllerChange = () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      if (reloading) return;
      reloading = true;
      cancelIdle = whenIdle(() => {
        try {
          env.storage?.setItem(UPDATED_KEY, '1');
        } catch {
          // No storage: the reload still happens, only the message after it is lost.
        }
        env.reload();
      });
    };
    container.addEventListener('controllerchange', onControllerChange);

    const checkIfDue = () => {
      if (Date.now() - lastCheck >= CHECK_THROTTLE_MS) void check();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkIfDue();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', checkIfDue);
    const timer = window.setInterval(() => void check(), CHECK_INTERVAL_MS);

    if (env.production) {
      void container
        .register('/sw.js')
        .then(() => {
          void check();
        })
        .catch(() => undefined);
    } else {
      void check();
    }

    return () => {
      container.removeEventListener('controllerchange', onControllerChange);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', checkIfDue);
      window.clearInterval(timer);
      cancelIdle?.();
    };
  }

  return { supported: container !== undefined, start, check };
}

/** An updater for the browser this page runs in (read each time, so a test can give it another). */
export function appUpdater(): AppUpdater {
  return createAppUpdater();
}

/** Called once by main.tsx. */
export function startAppUpdates(): () => void {
  return appUpdater().start();
}

/** True once after an update reload: the page says which version it now runs. */
export function consumeUpdated(storage: UpdateEnv['storage'] = liveEnv().storage): boolean {
  try {
    if (storage?.getItem(UPDATED_KEY) !== '1') return false;
    storage.removeItem(UPDATED_KEY);
    return true;
  } catch {
    return false;
  }
}

/** While `on`, the app counts as busy under `name`: an update reload waits for it to end. */
export function useBusy(name: string, on: boolean): void {
  const key = `${name}:${useId()}`;
  // A layout effect: a screen that is left stops being busy before the next one is laid out.
  useLayoutEffect(() => {
    setBusy(key, on);
    return () => setBusy(key, false);
  }, [key, on]);
}
