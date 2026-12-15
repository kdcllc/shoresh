// A tiny signal for "do not interrupt the learner": screens mark themselves busy while a
// review, a story or an edit is in progress, and work that would reshuffle the screen waits.

interface Waiter {
  callback: () => void;
  cancelled: boolean;
}

const keys = new Set<string>();
const waiters = new Set<Waiter>();

function flush(): void {
  if (keys.size > 0 || waiters.size === 0) return;
  const ready = [...waiters];
  waiters.clear();
  for (const waiter of ready) {
    queueMicrotask(() => {
      if (waiter.cancelled) return;
      if (keys.size > 0) {
        waiters.add(waiter); // became busy again before it could run
        return;
      }
      waiter.callback();
    });
  }
}

export function setBusy(key: string, on: boolean): void {
  if (on) keys.add(key);
  else keys.delete(key);
  flush();
}

export function isBusy(): boolean {
  return keys.size > 0;
}

/** True when a key other than `key` is on: the question a screen asks about the rest of the app. */
export function isBusyApart(key: string): boolean {
  for (const other of keys) if (other !== key) return true;
  return false;
}

/**
 * Runs `callback` (asynchronously) at once when nothing is busy, otherwise once when the
 * last key clears. The returned function cancels it.
 */
export function whenIdle(callback: () => void): () => void {
  const waiter: Waiter = { callback, cancelled: false };
  waiters.add(waiter);
  flush();
  return () => {
    waiter.cancelled = true;
    waiters.delete(waiter);
  };
}
