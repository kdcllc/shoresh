// Asks the browser to keep the app's data when space runs low, instead of clearing it unasked.
// Some browsers show a question for this, so it is asked only once there are words to keep.

import { liveQuery } from 'dexie';
import { db } from './db';

async function ask(): Promise<void> {
  try {
    if (await navigator.storage.persisted()) return;
    await navigator.storage.persist();
  } catch {
    // The browser refused: the app works as before.
  }
}

/**
 * Asks once per visit, as soon as the device holds a word: at the start for a returning learner,
 * after the first save for a new one. Never throws. Returns a function that stops waiting.
 */
export function startKeepStorage(): () => void {
  const storage = navigator.storage as Partial<StorageManager> | undefined;
  if (!storage?.persist || !storage.persisted) return () => undefined;
  let done = false;
  const subscription = liveQuery(() => db.words.count()).subscribe({
    next(count) {
      if (done || count === 0) return;
      done = true;
      void ask();
      // On the next turn: the first value can arrive before `subscription` is set.
      setTimeout(() => subscription.unsubscribe());
    },
    error() {
      // The database cannot be read: there is nothing to keep.
    },
  });
  return () => {
    done = true;
    subscription.unsubscribe();
  };
}
