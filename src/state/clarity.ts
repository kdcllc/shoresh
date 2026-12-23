// Usage recording with Microsoft Clarity: always on in the published app, with all text hidden
// (index.html masks the whole page). No consent question, no identify and no tags are used.

import Clarity from '@microsoft/clarity';

export const CLARITY_PROJECT_ID = 'ztlrflatwe';

/** In `sessionStorage`: this tab has opened an admin page. It holds no address and no account data. */
export const ADMIN_TAB_KEY = 'shoresh.adminTab';
const ADMIN_TAB_VALUE = '1';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export interface ClarityEnv {
  /** True in a production build. */
  production: boolean;
  hostname: string;
  /** The address of the page, and a way to change it without a new history entry. */
  href: string;
  state: unknown;
  replaceState(state: unknown, url: string): void;
  /** The tab's `sessionStorage`. Asking for it, and each call on it, may throw. */
  storage(): Pick<Storage, 'getItem' | 'setItem'> | undefined;
}

function liveEnv(): ClarityEnv {
  return {
    production: import.meta.env.PROD,
    hostname: location.hostname,
    href: location.href,
    state: history.state,
    replaceState: (state, url) => history.replaceState(state, '', url),
    storage: () => window.sessionStorage,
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

/** The admin pages are never recorded. The router ignores case and also decodes the path, so the path is decoded and compared in lower case. */
function onAdminPage(env: ClarityEnv): boolean {
  try {
    let path = new URL(env.href).pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      // A broken escape: the router matches the address as it stands, so compare that.
    }
    path = path.toLowerCase();
    return path === '/admin' || path.startsWith('/admin/');
  } catch {
    return false;
  }
}

/**
 * True on an admin page, and in a tab that has opened one before. A reload keeps the tab's history, so after
 * /admin, an in-app link away and a reload, Back shows the admin page again in the reloaded document. The record
 * in `sessionStorage`, which a reload also keeps, holds Clarity off there. Without a working `sessionStorage`
 * only the address of the load counts, and that way back stays open. Never throws.
 */
function inAdminTab(env: ClarityEnv): boolean {
  const admin = onAdminPage(env);
  try {
    const storage = env.storage();
    if (!storage) return admin;
    if (admin) storage.setItem(ADMIN_TAB_KEY, ADMIN_TAB_VALUE);
    return admin || storage.getItem(ADMIN_TAB_KEY) === ADMIN_TAB_VALUE;
  } catch {
    return admin;
  }
}

/**
 * Starts the recording once, in a production build on a public host, unless the tab has opened an admin page.
 * Never throws.
 *
 * This runs once per page load, so it cannot stop a recording that already runs: a link to `/admin` from a page
 * that is not an admin page must be a plain link (a full page load), as in `AdminLink.tsx`. An in-app link would
 * open the admin page in a recorded document.
 */
export function startClarity(env: ClarityEnv = liveEnv()): void {
  dropSearchParameter(env);
  // Asked first, so that the record is left on every host and build, also where nothing is recorded.
  if (inAdminTab(env) || !env.production || LOCAL_HOSTS.has(env.hostname)) return;
  try {
    Clarity.init(CLARITY_PROJECT_ID);
  } catch {
    // A blocked or failing script must never stop the app.
  }
}
