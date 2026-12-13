import { useEffect } from 'react';

/** Sets the browser tab title to `<title> · Shoresh`. */
export function usePageTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} · Shoresh`;
  }, [title]);
}
