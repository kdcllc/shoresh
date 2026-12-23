import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import {
  createBrowserRouter,
  createMemoryRouter,
  Link,
  Outlet,
  RouterProvider,
  ScrollRestoration,
  useLocation,
  useMatches,
  useNavigationType,
  type RouteObject,
} from 'react-router-dom';
import { api as defaultApi, type ApiClient } from './data/apiClient';
import { EmptyState } from './components/EmptyState';
import { Nav } from './components/Nav';
import { ToastProvider } from './components/Toast';
import { usePageTitle } from './components/usePageTitle';
import { AdminRoute } from './features/admin/AdminRoute';
import { SignInPage } from './features/account/SignInPage';
import { LearnerMovedToast, SyncNotice } from './features/account/SyncNotice';
import { ReviewPage } from './features/review/ReviewPage';
import { BuildPage } from './features/build/BuildPage';
import { HelpPage } from './features/help/HelpPage';
import { RootPage } from './features/roots/RootPage';
import { RootsPage } from './features/roots/RootsPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { UpdatedNotice } from './features/settings/AboutSection';
import { StoriesPage } from './features/stories/StoriesPage';
import { GuideAutoOpen, GuidePage } from './features/welcome/GuidePage';
import { WordDetailPage } from './features/words/WordDetailPage';
import { ImportPage } from './features/words/ImportPage';
import { WordForm } from './features/words/WordForm';
import { WordsPage } from './features/words/WordsPage';
import { AccountProvider, useAccount } from './state/AccountState';
import { AppStateProvider } from './state/AppState';

export interface AppProps {
  /** `'memory'` uses a memory router (tests); default `'browser'`. */
  router?: 'browser' | 'memory';
  /** First path for the memory router; default `/`. */
  initialPath?: string;
  /**
   * `'required'`: the sign-in screen is shown until a learner signs in, and words sync with the
   * account. `'off'`: no accounts, as before. Default `'required'` with the browser router and
   * `'off'` with the memory router.
   */
  account?: 'required' | 'off';
  /** The API client; default the real one (tests pass a fake). */
  api?: ApiClient;
}

function NotFound() {
  usePageTitle('Page not found');
  return (
    <section>
      <h1>Page not found</h1>
      <EmptyState title="There is nothing at this address." actions={<Link to="/">Back to your words</Link>} />
    </section>
  );
}

interface RouteHandle {
  title: string;
}

/** Every route with its page title: the one table the layout reads the title from. */
function buildRoutes(): RouteObject[] {
  const page = (path: string, title: string, element: ReactElement): RouteObject => ({
    path,
    element,
    handle: { title } satisfies RouteHandle,
  });
  return [
    {
      element: <Layout />,
      children: [
        page('/', 'Words', <WordsPage />),
        page('/words/new', 'Add word', <WordForm />),
        page('/words/import', 'Import words', <ImportPage />),
        page('/words/:id', 'Word', <WordDetailPage />),
        page('/review', 'Review', <ReviewPage />),
        page('/roots', 'Roots', <RootsPage />),
        page('/roots/:root', 'Root', <RootPage />),
        page('/build', 'Build words', <BuildPage />),
        page('/stories', 'Stories', <StoriesPage />),
        page('/guide', 'Guide', <GuidePage />),
        page('/help', 'Help', <HelpPage />),
        page('/settings', 'Settings', <SettingsPage />),
        page('/admin', 'Admin', <AdminRoute page="accounts" notFound={<NotFound />} />),
        page('/admin/accounts/:id', 'Account', <AdminRoute page="account" notFound={<NotFound />} />),
        page('*', 'Page not found', <NotFound />),
      ],
    },
  ];
}

/** Rendered before the outlet, so a screen's own usePageTitle runs after it and wins. */
function RouteTitle() {
  const matches = useMatches();
  const handle = matches[matches.length - 1]?.handle as RouteHandle | undefined;
  usePageTitle(handle?.title ?? 'Shoresh');
  return null;
}

const RESTORE_GIVE_UP_MS = 4000;

/**
 * ScrollRestoration scrolls once, right after the page draws. A page whose content arrives
 * later (Words, Stories) is still too short then, so on Back or Forward this scrolls to the
 * saved position again as <main> grows. It stops when it succeeds, when the user scrolls or
 * touches the page, after a few seconds, and on navigation or unmount.
 */
function useRestoreScrollOnBack(mainRef: RefObject<HTMLElement | null>) {
  const location = useLocation();
  const navType = useNavigationType();
  const positions = useRef(new Map<string, number>());
  const currentKey = useRef(location.key);
  const restoring = useRef(false);

  // Before the next paint: the new page's first scroll event must not be saved under the old key.
  useLayoutEffect(() => {
    currentKey.current = location.key;
  }, [location.key]);

  useEffect(() => {
    const onScroll = () => {
      if (!restoring.current) positions.current.set(currentKey.current, window.scrollY);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (navType !== 'POP') return undefined;
    const target = positions.current.get(location.key);
    const main = mainRef.current;
    if (!target || !main) return undefined;

    const userEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => attempt());
    const timer = window.setTimeout(stop, RESTORE_GIVE_UP_MS);

    function stop() {
      restoring.current = false;
      observer?.disconnect();
      window.clearTimeout(timer);
      userEvents.forEach((name) => window.removeEventListener(name, stop));
    }
    function attempt() {
      window.scrollTo({ top: target as number, behavior: 'instant' });
      if (Math.abs(window.scrollY - (target as number)) <= 1) stop();
    }

    restoring.current = true;
    userEvents.forEach((name) => window.addEventListener(name, stop, { passive: true }));
    observer?.observe(main);
    attempt();
    return stop;
  }, [location.key, navType, mainRef]);
}

/** True after this visit went through a first sync: the one time the guide may open by itself. */
const FirstSignInContext = createContext(false);

/** The frame around every page; exported so tests can mount it with their own routes. */
export function Layout() {
  const { pathname } = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const firstSignIn = useContext(FirstSignInContext);
  const { hash } = useLocation();
  const lastPath = useRef(pathname);

  // Move focus to the page when the pathname changes (not on first load or query changes). A page
  // that already focused the heading named by the address hash (a Help lesson) keeps it. Ids are
  // compared as raw strings; the hash is not decoded.
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    const id = hash.slice(1);
    if (id !== '' && document.activeElement?.id === id) return;
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname, hash]);

  useRestoreScrollOnBack(mainRef);

  return (
    <div className="app">
      <a
        className="skip-link"
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          mainRef.current?.focus();
        }}
      >
        Skip to content
      </a>
      <Nav />
      <GuideAutoOpen fresh={firstSignIn} />
      <main id="main" className="app-main" tabIndex={-1} ref={mainRef}>
        <RouteTitle />
        <LearnerMovedToast />
        <SyncNotice>
          <Outlet />
        </SyncNotice>
      </main>
      <ScrollRestoration />
    </div>
  );
}

/** Shows the sign-in screen in place of the app until the account is ready. */
function Gate({ children }: { children: ReactNode }) {
  const { gate } = useAccount();
  // A first sync on this visit means the learner just signed in here; a device opened again later never has one.
  const [firstSignIn, setFirstSignIn] = useState(false);
  if (gate.kind === 'first-sync' && !firstSignIn) setFirstSignIn(true);
  return gate.kind === 'ready' ? (
    <FirstSignInContext.Provider value={firstSignIn}>{children}</FirstSignInContext.Provider>
  ) : (
    <SignInPage />
  );
}

export function App({ router = 'browser', initialPath = '/', account, api = defaultApi }: AppProps = {}) {
  const mode = account ?? (router === 'memory' ? 'off' : 'required');
  // Created once per mount, never at module level.
  const [dataRouter] = useState(() =>
    router === 'memory'
      ? createMemoryRouter(buildRoutes(), { initialEntries: [initialPath] })
      : createBrowserRouter(buildRoutes()),
  );
  const app = (
    <AppStateProvider>
      <RouterProvider router={dataRouter} />
    </AppStateProvider>
  );
  // The one toast region sits above the gate, so a message shows on the sign-in and first-sync screens too.
  if (mode === 'off') {
    return (
      <ToastProvider>
        <UpdatedNotice />
        {app}
      </ToastProvider>
    );
  }
  // The router is created above the gate, so the address first opened is shown after sign-in.
  return (
    <ToastProvider>
      <UpdatedNotice />
      <AccountProvider api={api}>
        <Gate>{app}</Gate>
      </AccountProvider>
    </ToastProvider>
  );
}
