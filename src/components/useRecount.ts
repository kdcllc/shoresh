import { useEffect, useState } from 'react';

const RECOUNT_MS = 60_000;

/**
 * A number that rises by one each time the page becomes visible again and every 60 seconds while
 * it is visible. Screens list it as a dependency to count again what changes with time.
 * It does not count while the page is hidden, and removes its listener and timer on unmount.
 */
export function useRecount(): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let timer: number | undefined;
    const stop = () => {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
    };
    const start = () => {
      stop();
      timer = window.setInterval(() => setCount((n) => n + 1), RECOUNT_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setCount((n) => n + 1);
        start();
      } else {
        stop();
      }
    };
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, []);

  return count;
}
