// Usage recording with Microsoft Clarity: always on in the published app, with all text hidden
// (index.html masks the whole page). No consent question, no identify and no tags are used.

import Clarity from '@microsoft/clarity';

export const CLARITY_PROJECT_ID = 'ztlrflatwe';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export interface ClarityEnv {
  /** True in a production build. */
  production: boolean;
  hostname: string;
  /** The address of the page, and a way to change it without a new history entry. */
  href: string;
  state: unknown;
  replaceState(state: unknown, url: string): void;
}

function liveEnv(): ClarityEnv {
  return {
    production: import.meta.env.PROD,
    hostname: location.hostname,
    href: location.href,
    state: history.state,
    replaceState: (state, url) => history.replaceState(state, '', url),
  };
}

/** An old bookmark of a word search carries `?q=`; it is dropped so the search text never reaches an address. */
function dropSearchParameter(env: ClarityEnv): void {
  try {
    const url = new URL(env.href);
    if (!url.searchParams.has('q')) return;
    url.searchParams.delete('q');
    env.replaceState(env.state, url.pathname + url.search + url.hash);
  } catch {
    // An address that cannot be read is left as it is.
  }
}

/** Starts the recording once, in a production build on a public host. Never throws. */
export function startClarity(env: ClarityEnv = liveEnv()): void {
  dropSearchParameter(env);
  if (!env.production || LOCAL_HOSTS.has(env.hostname)) return;
  try {
    Clarity.init(CLARITY_PROJECT_ID);
  } catch {
    // A blocked or failing script must never stop the app.
  }
}
