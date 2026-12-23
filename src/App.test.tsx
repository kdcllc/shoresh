import { useState, type ReactElement } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Link, RouterProvider, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, Layout } from './App';
import { ToastProvider } from './components/Toast';
import { usePageTitle } from './components/usePageTitle';
import { useUnsavedGuard } from './components/useUnsavedGuard';
import { addLearner, db, ensureDefaultLearner, getSetting, setSetting } from './data/db';
import { AppStateProvider } from './state/AppState';
import { openAccountMenu } from '../tests/helpers/accountMenu';

beforeEach(async () => {
  window.scrollTo = vi.fn();
  document.title = '';
  await db.delete();
  await db.open();
});

/** Waits until the header shows the default learner "Me". */
async function waitLoaded() {
  await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
}

function nav() {
  return screen.getByRole('navigation', { name: 'Main' });
}

describe('App', () => {
  it('renders with no outer provider, creates the default learner and shows the words page', async () => {
    render(<App router="memory" />);
    expect(await screen.findByText('No words yet. Add the words you learned today.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Shoresh' })).toBeInTheDocument();
    await waitLoaded();
    expect(await db.learners.count()).toBe(1);
  });

  it('shows the five navigation links and marks the active one with aria-current="page"', async () => {
    render(<App router="memory" initialPath="/review" />);
    const links = within(nav()).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Words', 'Review', 'Roots', 'Stories', 'Settings']);
    expect(within(nav()).getByRole('link', { name: 'Review' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav()).getByRole('link', { name: 'Words' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('heading', { level: 1, name: 'Review' })).toBeInTheDocument();
    await waitLoaded();
  });

  it.each([
    ['/review', 'Review'],
    ['/roots', 'Roots'],
    ['/roots/כתב', 'Root'],
    ['/stories', 'Stories'],
    ['/settings', 'Settings'],
    ['/words/new', 'Add word'],
    ['/nowhere', 'Page not found'],
  ])('routes %s to the "%s" page', async (path, heading) => {
    render(<App router="memory" initialPath={path} />);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    await waitLoaded();
  });

  it('navigates between pages through the nav and moves aria-current', async () => {
    const user = userEvent.setup();
    render(<App router="memory" />);
    await screen.findByText('No words yet. Add the words you learned today.');
    expect(within(nav()).getByRole('link', { name: 'Words' })).toHaveAttribute('aria-current', 'page');

    await user.click(within(nav()).getByRole('link', { name: 'Stories' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Stories' })).toBeInTheDocument();
    expect(within(nav()).getByRole('link', { name: 'Stories' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav()).getByRole('link', { name: 'Words' })).not.toHaveAttribute('aria-current');
  });

  it('marks Words active on word pages', async () => {
    render(<App router="memory" initialPath="/words/new" />);
    await waitLoaded();
    expect(within(nav()).getByRole('link', { name: 'Words' })).toHaveAttribute('aria-current', 'page');
  });

  it('remembers the active learner in settings key activeLearnerId', async () => {
    const user = userEvent.setup();
    await ensureDefaultLearner();
    // A later createdAt keeps "Me" the default (first) learner.
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    render(<App router="memory" />);
    await screen.findByText('No words yet. Add the words you learned today.');
    await user.selectOptions(await openAccountMenu(user), dana.id);
    expect(await within(screen.getByRole('banner')).findByText('Dana', { selector: 'bdi' })).toBeInTheDocument();
    await expect.poll(() => getSetting('activeLearnerId', null)).toBe(dana.id);
  });

  it('restores the active learner from settings key activeLearnerId on start-up', async () => {
    await ensureDefaultLearner();
    // A later createdAt keeps "Me" the default (first) learner.
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    await setSetting('activeLearnerId', dana.id);
    // Precondition: the stored id is Dana's, not the default learner's.
    expect(await getSetting('activeLearnerId', null)).toBe(dana.id);
    render(<App router="memory" />);
    expect(await within(screen.getByRole('banner')).findByText('Dana', { selector: 'bdi' })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).queryByText('Me', { selector: 'bdi' })).not.toBeInTheDocument();
  });
});

describe('App shell', () => {
  it('has a skip link to the main region before the header and navigation', async () => {
    render(<App router="memory" />);
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveAttribute('href', '#main');
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main');
    expect(main).toHaveAttribute('tabindex', '-1');
    expect(skip.compareDocumentPosition(screen.getByRole('banner')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('banner').compareDocumentPosition(nav()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(nav().compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const user = userEvent.setup();
    await user.click(skip);
    expect(main).toHaveFocus();
    await waitLoaded();
  });

  it.each([
    ['/', 'Words'],
    ['/words/new', 'Add word'],
    ['/words/import', 'Import words'],
    ['/words/none', 'Word'],
    ['/review', 'Review'],
    ['/roots', 'Roots'],
    ['/roots/כתב', 'Root'],
    ['/stories', 'Stories'],
    ['/guide', 'Guide'],
    ['/settings', 'Settings'],
    ['/nowhere', 'Page not found'],
  ])('sets the document title for %s', async (path, title) => {
    render(<App router="memory" initialPath={path} />);
    await waitLoaded();
    expect(document.title).toBe(`${title} · Shoresh`);
  });

  it('updates the title and moves focus to main when the pathname changes', async () => {
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLoaded();
    expect(screen.getByRole('main')).not.toHaveFocus();
    await user.click(within(nav()).getByRole('link', { name: 'Stories' }));
    expect(document.title).toBe('Stories · Shoresh');
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('keeps the header element across navigation', async () => {
    const user = userEvent.setup();
    render(<App router="memory" />);
    await waitLoaded();
    const header = screen.getByRole('banner');
    await user.click(within(nav()).getByRole('link', { name: 'Roots' }));
    expect(screen.getByRole('banner')).toBe(header);
  });

  it('does not steal focus on first load', async () => {
    render(<App router="memory" initialPath="/settings" />);
    await waitLoaded();
    expect(screen.getByRole('main')).not.toHaveFocus();
    expect(document.body).toHaveFocus();
  });

  it('shows the learner name once, inside a bdi, with a select named Switch learner', async () => {
    render(<App router="memory" />);
    const header = screen.getByRole('banner');
    expect(within(header).getByText('…', { selector: 'bdi' })).toBeInTheDocument();
    await waitLoaded();
    expect(header.querySelectorAll('bdi')).toHaveLength(1);
    await openAccountMenu();
    expect(within(header).getByRole('combobox', { name: 'Switch learner' })).toBeInTheDocument();
    expect(within(header).getByRole('link', { name: 'Shoresh' })).toHaveAttribute('translate', 'no');
  });

  it('gives the not-found page its heading and a way back', async () => {
    render(<App router="memory" initialPath="/nowhere" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to your words' })).toHaveAttribute('href', '/');
    await waitLoaded();
  });
});

function TitledPage() {
  usePageTitle('Own title');
  return <h1>Own</h1>;
}

function renderLayout(routes: { path: string; element: ReactElement; title: string }[], initial = '/') {
  const router = createMemoryRouter(
    [{ element: <Layout />, children: routes.map((r) => ({ path: r.path, element: r.element, handle: { title: r.title } })) }],
    { initialEntries: [initial] },
  );
  render(
    <AppStateProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </AppStateProvider>,
  );
  return router;
}

describe('page title and focus inside the layout', () => {
  it('lets a screen that calls usePageTitle win over the layout title on first load', async () => {
    renderLayout([{ path: '/', element: <TitledPage />, title: 'Layout title' }]);
    await waitLoaded();
    expect(document.title).toBe('Own title · Shoresh');
  });

  it('does not move focus when only the query string changes', async () => {
    const user = userEvent.setup();
    renderLayout([{ path: '/', element: <Link to="/?q=1">Filter</Link>, title: 'Words' }]);
    await waitLoaded();
    await user.click(screen.getByRole('link', { name: 'Filter' }));
    expect(screen.getByRole('link', { name: 'Filter' })).toHaveFocus();
    expect(screen.getByRole('main')).not.toHaveFocus();
  });

  it('keeps focus on a lesson heading after a link from another page', async () => {
    const user = userEvent.setup();
    render(<App router="memory" initialPath="/roots" />);
    await waitLoaded();
    await user.click(await screen.findByRole('link', { name: 'How roots work' }));
    await screen.findByRole('heading', { level: 1, name: 'Help' });
    const heading = document.getElementById('what-is-a-root');
    expect(heading).not.toBeNull();
    expect(heading).toHaveFocus();
    expect(screen.getByRole('main')).not.toHaveFocus();
  });

  it('moves focus to main when a stray percent sign is in the hash', async () => {
    const user = userEvent.setup();
    renderLayout([
      { path: '/', element: <Link to="/help#100%">Go</Link>, title: 'Home' },
      { path: '/help', element: <h1>Help</h1>, title: 'Help' },
    ]);
    await waitLoaded();
    await user.click(screen.getByRole('link', { name: 'Go' }));
    expect(await screen.findByRole('heading', { name: 'Help' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('moves focus to main when an element that survives the navigation has focus and no hash matches', async () => {
    const user = userEvent.setup();
    function Survivor({ to, label }: { to: string; label: string }) {
      return (
        <>
          <button id="keep" type="button">
            Keep
          </button>
          <Link to={to}>{label}</Link>
        </>
      );
    }
    renderLayout([
      { path: '/', element: <Survivor to="/other" label="Next" />, title: 'One' },
      { path: '/other', element: <Survivor to="/" label="Back" />, title: 'Two' },
    ]);
    await waitLoaded();
    await user.click(screen.getByRole('link', { name: 'Next' }));
    await screen.findByRole('link', { name: 'Back' });
    // The button is still mounted but is no longer focused; focus it, then navigate by script.
    const keep = document.getElementById('keep') as HTMLElement;
    keep.focus();
    expect(keep).toHaveFocus();
    await act(async () => {
      keep.closest('main')!.querySelector('a')!.click();
    });
    expect(screen.getByRole('main')).toHaveFocus();
    expect(keep).not.toHaveFocus();
  });
});

function GuardedForm({ saveTo }: { saveTo?: string }) {
  const [text, setText] = useState('');
  const { guard, allowNext } = useUnsavedGuard(text !== '');
  const navigate = useNavigate();
  return (
    <div>
      <label>
        Note
        <input value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <Link to="/other">Go elsewhere</Link>
      <Link to="/?q=1">Filter</Link>
      <button
        type="button"
        onClick={() => {
          allowNext();
          navigate(saveTo ?? '/other');
        }}
      >
        Save
      </button>
      {guard}
    </div>
  );
}

describe('useUnsavedGuard', () => {
  function setup() {
    return renderLayout([
      { path: '/', element: <GuardedForm />, title: 'Form' },
      { path: '/other', element: <h1>Other page</h1>, title: 'Other' },
    ]);
  }

  it('lets navigation through when nothing is dirty', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(await screen.findByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lets a query-only navigation through while dirty and keeps the draft', async () => {
    const user = userEvent.setup();
    const router = setup();
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'draft');
    await user.click(screen.getByRole('link', { name: 'Filter' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(router.state.location.search).toBe('?q=1');
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('draft');
  });

  it('allowNext lets only one navigation through', async () => {
    const user = userEvent.setup();
    renderLayout([
      { path: '/', element: <GuardedForm saveTo="/?saved=1" />, title: 'Form' },
      { path: '/other', element: <h1>Other page</h1>, title: 'Other' },
    ]);
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'draft');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Other page' })).not.toBeInTheDocument();
  });

  it('asks first when dirty and Stay keeps the page and its input', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'draft');
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    await user.click(within(dialog).getByRole('button', { name: 'Stay' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('draft');
    expect(screen.queryByRole('heading', { name: 'Other page' })).not.toBeInTheDocument();
  });

  it('Leave goes to the chosen page and focus ends on main', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'draft');
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    await user.click(within(dialog).getByRole('button', { name: 'Leave' }));
    expect(await screen.findByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('allowNext lets the next navigation through without asking', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'draft');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('registers beforeunload only while dirty', async () => {
    const user = userEvent.setup();
    const add = vi.spyOn(window, 'addEventListener');
    setup();
    expect(add.mock.calls.some(([type]) => type === 'beforeunload')).toBe(false);
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'x');
    expect(add.mock.calls.some(([type]) => type === 'beforeunload')).toBe(true);
    add.mockRestore();
    const whileDirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(whileDirty);
    expect(whileDirty.defaultPrevented).toBe(true);
    await user.clear(screen.getByRole('textbox', { name: 'Note' }));
    const whenClean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(whenClean);
    expect(whenClean.defaultPrevented).toBe(false);
  });
});

describe('scroll position on Back', () => {
  let y = 0;
  let maxY = 3000;
  let grow: () => void = () => undefined;
  const original = window.ResizeObserver;

  beforeEach(() => {
    y = 0;
    maxY = 3000;
    grow = () => undefined;
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => y });
    window.scrollTo = vi.fn((x: number | ScrollToOptions, top?: number) => {
      y = Math.min((typeof x === 'object' ? x.top : top) ?? 0, maxY);
    }) as unknown as typeof window.scrollTo;
    window.ResizeObserver = class {
      constructor(cb: () => void) {
        grow = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {
        grow = () => undefined;
      }
    } as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.ResizeObserver = original;
    // @ts-expect-error remove the test override so jsdom's own value shows again
    delete window.scrollY;
  });

  function setup() {
    return renderLayout([
      { path: '/', element: <Link to="/other">Go elsewhere</Link>, title: 'Words' },
      { path: '/other', element: <h1>Other page</h1>, title: 'Other' },
    ]);
  }

  function scrollPageTo(top: number) {
    y = top;
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });
  }

  it('scrolls to the saved position again once the page grows tall enough, unless the user scrolls', async () => {
    const user = userEvent.setup();
    const router = setup();
    await waitLoaded();
    scrollPageTo(300);
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(await screen.findByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    expect(y).toBe(0); // a new page starts at the top (ScrollRestoration)

    maxY = 0; // Back: the old page is still empty when the router first scrolls
    await act(async () => {
      await router.navigate(-1);
    });
    expect(y).toBe(0);
    maxY = 3000; // the content arrives
    act(() => grow());
    expect(y).toBe(300);
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 300, behavior: 'instant' });

    // The same again, but the user scrolls before the content arrives: the restore stops.
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(await screen.findByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    maxY = 0;
    await act(async () => {
      await router.navigate(-1);
    });
    expect(screen.getByRole('link', { name: 'Go elsewhere' })).toBeInTheDocument();
    window.dispatchEvent(new Event('wheel'));
    maxY = 3000;
    act(() => grow());
    expect(y).toBe(0);
  });

  it('keeps a separate position for each page on Back and Forward', async () => {
    const user = userEvent.setup();
    const router = setup();
    await waitLoaded();
    scrollPageTo(300);
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(await screen.findByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    scrollPageTo(500);

    await act(async () => {
      await router.navigate(-1);
    });
    expect(screen.getByRole('link', { name: 'Go elsewhere' })).toBeInTheDocument();
    expect(y).toBe(300);
    await act(async () => {
      await router.navigate(1);
    });
    expect(screen.getByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    expect(y).toBe(500);
  });

  /** Visit the first page, scroll it to `top`, go to the other page, and return to the first one with an empty page. */
  async function leaveAndGoBack(router: ReturnType<typeof setup>, top: number) {
    const user = userEvent.setup();
    await waitLoaded();
    scrollPageTo(top);
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(await screen.findByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    maxY = 0;
    await act(async () => {
      await router.navigate(-1);
    });
    expect(screen.getByRole('link', { name: 'Go elsewhere' })).toBeInTheDocument();
  }

  it('gives up after 4 seconds', async () => {
    const router = setup();
    await waitLoaded();
    scrollPageTo(300);
    await act(async () => {
      await router.navigate('/other');
    });
    maxY = 0;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => {
      await router.navigate(-1);
    });
    const calls = () => vi.mocked(window.scrollTo).mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    const before = calls();
    act(() => grow()); // still restoring: it tries again
    expect(calls()).toBe(before + 1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    maxY = 3000;
    act(() => grow()); // gave up: the page growing no longer scrolls
    expect(calls()).toBe(before + 1);
    expect(y).toBe(0);
  });

  it('restores only on Back and Forward, not on a link click', async () => {
    // The router makes location keys with Math.random. One fixed value gives the other page the same key on
    // every visit, so its saved position is found after a link click too: only the POP check stops the restore.
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const user = userEvent.setup();
    const router = setup();
    await waitLoaded();
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(await screen.findByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    const key = router.state.location.key;
    scrollPageTo(500);
    await act(async () => {
      await router.navigate(-1);
    });
    vi.mocked(window.scrollTo).mockClear();
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(await screen.findByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    expect(router.state.location.key).toBe(key);
    expect(window.scrollTo).not.toHaveBeenCalledWith({ top: 500, behavior: 'instant' });
    // Forward to the same page does restore.
    await act(async () => {
      await router.navigate(-1);
    });
    await act(async () => {
      await router.navigate(1);
    });
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 500, behavior: 'instant' });
  });

  it('does not save a position while a restore is running', async () => {
    const router = setup();
    await leaveAndGoBack(router, 300);
    // The router scrolled to the top of the still empty page: that scroll event is not the learner's position.
    scrollPageTo(0);
    maxY = 3000;
    act(() => grow());
    expect(y).toBe(300);
    await act(async () => {
      await router.navigate(1);
    });
    expect(screen.getByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    maxY = 0;
    await act(async () => {
      await router.navigate(-1);
    });
    maxY = 3000;
    act(() => grow());
    expect(y).toBe(300);
  });

  it('moves focus to main without scrolling', async () => {
    const user = userEvent.setup();
    setup();
    await waitLoaded();
    const focus = vi.spyOn(screen.getByRole('main'), 'focus');
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(await screen.findByRole('heading', { name: 'Other page' })).toBeInTheDocument();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });
});
