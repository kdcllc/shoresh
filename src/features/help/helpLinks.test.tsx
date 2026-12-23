// The links to Help, through the real app: the header link, the links on Roots, a root, Build words
// and the Guide, where each one leads, and that every `/help#...` address the app uses is an id on
// the Help page. No network: the Pealim client is faked.

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { db } from '../../data/db';
import type { PealimResult } from '../../domain/api';
import { BINYANIM } from '../../domain/roots';

// Small fixed forms, so these checks do not depend on the engine.
vi.mock('../../domain/morphology/nounForms', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../domain/morphology/nounForms')>()),
  inflectNoun: ({ hebrew }: { hebrew: string }) =>
    hebrew === 'סֵפֶר'
      ? { plural: 'סְפָרִים', forms: { 's.construct': { hebrew: 'סֵפֶר', rules: ['strong.template'] }, 's.1s': { hebrew: 'סִפְרִי', rules: ['strong.template'] }, 'p.1s': { hebrew: 'סְפָרַי', rules: ['strong.template'] } } }
      : null,
}));

const lookUp = vi.hoisted(() => vi.fn<(word: string) => Promise<PealimResult>>());

vi.mock('../../data/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/apiClient')>();
  return { ...actual, api: { ...actual.api, lookUpPealim: (word: string) => lookUp(word) } };
});

beforeEach(async () => {
  lookUp.mockReset();
  lookUp.mockImplementation((word) => Promise.resolve({ word, matches: [], others: [] }));
  await db.delete();
  await db.open();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Renders the app and waits until it has loaded the learner, so no read is left running at the end. */
async function renderApp(path: string) {
  const user = userEvent.setup();
  render(<App router="memory" initialPath={path} />);
  await within(screen.getByRole('banner')).findByText(/^[^…]+$/, { selector: 'bdi' });
  return user;
}

const href = (el: HTMLElement) => el.getAttribute('href');
const KATAV_ROOT = 'כתב';
const GUESSED_ROOT = 'שער'; // a root the app builds with guessed details (see build.test.tsx)

describe('the header Help link', () => {
  it.each(['/', '/roots', '/build', '/settings', '/guide'])('is in the header of %s and goes to /help', async (path) => {
    await renderApp(path);
    const link = within(screen.getByRole('banner')).getByRole('link', { name: 'Help' });
    expect(href(link)).toBe('/help');
    expect(link).not.toHaveAttribute('aria-current');
  });

  it('is marked as the current page on /help and on a lesson address', async () => {
    await renderApp('/help');
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Help' })).toHaveAttribute('aria-current', 'page');
    cleanup();
    await renderApp('/help#weak-roots');
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Help' })).toHaveAttribute('aria-current', 'page');
  });

  it('is not added to the bottom navigation', async () => {
    await renderApp('/');
    expect(within(screen.getByRole('navigation', { name: 'Main' })).queryByRole('link', { name: 'Help' })).toBeNull();
  });
});

describe('the lesson links', () => {
  it('Roots page: "How roots work" goes to what-is-a-root', async () => {
    await renderApp('/roots');
    expect(href(screen.getByRole('link', { name: 'How roots work' }))).toBe('/help#what-is-a-root');
  });

  it('Root page: "How words are built from a root" goes to build-a-word', async () => {
    await renderApp(`/roots/${KATAV_ROOT}`);
    expect(href(await screen.findByRole('link', { name: 'How words are built from a root' }))).toBe('/help#build-a-word');
  });

  it('Build words, Verbs tab: "About <pattern>" follows the selected pattern', async () => {
    const user = await renderApp(`/build?root=${KATAV_ROOT}`);
    const paal = BINYANIM.find((b) => b.id === 'paal');
    const hifil = BINYANIM.find((b) => b.id === 'hifil');
    expect(href(await screen.findByRole('link', { name: `About ${paal?.name}` }))).toBe('/help#binyan-paal');

    const list = await screen.findByRole('list', { name: 'Binyan' });
    await user.click(within(list).getByRole('button', { name: new RegExp(`^${hifil?.name}`) }));
    expect(href(await screen.findByRole('link', { name: `About ${hifil?.name}` }))).toBe('/help#binyan-hifil');
    expect(screen.queryByRole('link', { name: `About ${paal?.name}` })).toBeNull();
  });

  it('Build words, Nouns tab: "How noun patterns work" goes to noun-patterns', async () => {
    const user = await renderApp(`/build?root=${KATAV_ROOT}`);
    await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
    expect(href(await screen.findByRole('link', { name: 'How noun patterns work' }))).toBe('/help#noun-patterns');
  });

  it('the open notice of guessed details has "Why Shoresh guesses" to weak-roots, on both tabs', async () => {
    const user = await renderApp(`/build?root=${GUESSED_ROOT}`);
    await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
    await user.click(await screen.findByRole('button', { name: /Shoresh guessed/ }));
    expect(href(screen.getByRole('link', { name: 'Why Shoresh guesses' }))).toBe('/help#weak-roots');

    await user.click(screen.getByRole('tab', { name: 'Verbs' }));
    const notice = await screen.findByRole('button', { name: /Shoresh guessed/ });
    if (notice.getAttribute('aria-expanded') !== 'true') await user.click(notice);
    expect(href(screen.getByRole('link', { name: 'Why Shoresh guesses' }))).toBe('/help#weak-roots');
  });

  it('keeps "How this works" on Build words, to /help', async () => {
    await renderApp('/build');
    expect(href(screen.getByRole('link', { name: 'How this works' }))).toBe('/help');
  });

  it('the Guide step "Learn how it works" goes to build-a-word', async () => {
    await renderApp('/guide');
    expect(href(screen.getByRole('link', { name: 'Learn how it works' }))).toBe('/help#build-a-word');
  });
});

describe('following a link', () => {
  it('the header link shows the Help page', async () => {
    const user = await renderApp('/');
    await user.click(within(screen.getByRole('banner')).getByRole('link', { name: 'Help' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Help' })).toBeInTheDocument();
    expect(document.title).toBe('Help · Shoresh');
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  it('a lesson link focuses the heading of its lesson', async () => {
    const user = await renderApp('/roots');
    await user.click(screen.getByRole('link', { name: 'How roots work' }));
    const heading = await screen.findByRole('heading', { level: 2, name: 'What a root is' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(heading.id).toBe('what-is-a-root');
  });

  it('a verb-pattern link focuses the heading of that pattern', async () => {
    const user = await renderApp(`/build?root=${KATAV_ROOT}&binyan=hifil`);
    await user.click(await screen.findByRole('link', { name: `About ${BINYANIM.find((b) => b.id === 'hifil')?.name}` }));
    await screen.findByRole('heading', { level: 1, name: 'Help' });
    await waitFor(() => expect(document.activeElement?.id).toBe('binyan-hifil'));
    expect(document.activeElement?.tagName).toBe('H3');
  });

  it('a noun-pattern link focuses its lesson heading', async () => {
    const user = await renderApp(`/build?root=${KATAV_ROOT}`);
    await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
    await user.click(await screen.findByRole('link', { name: 'How noun patterns work' }));
    const heading = await screen.findByRole('heading', { level: 2, name: 'Noun patterns' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });
});

describe('every /help# address the app uses', () => {
  /** The /help# addresses on the page now shown. */
  function helpHashes(): string[] {
    return Array.from(document.querySelectorAll('a'))
      .map((a) => a.getAttribute('href') ?? '')
      .filter((h) => h.startsWith('/help#'))
      .map((h) => h.slice('/help#'.length));
  }

  it('is an id on the Help page', async () => {
    const used = new Set<string>();
    const collect = async (path: string, afterRender?: (user: ReturnType<typeof userEvent.setup>) => Promise<void>) => {
      const user = await renderApp(path);
      await afterRender?.(user);
      for (const h of helpHashes()) used.add(h);
      cleanup();
    };

    await collect('/roots');
    await collect(`/roots/${KATAV_ROOT}`, async () => {
      await screen.findByRole('link', { name: 'How words are built from a root' });
    });
    await collect('/guide');
    for (const b of BINYANIM) {
      await collect(`/build?root=${KATAV_ROOT}&binyan=${b.id}`, async () => {
        await screen.findByRole('link', { name: `About ${b.name}` });
      });
    }
    await collect(`/build?root=${GUESSED_ROOT}`, async (user) => {
      await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
      await screen.findByRole('link', { name: 'How noun patterns work' });
      await user.click(await screen.findByRole('button', { name: /Shoresh guessed/ }));
    });

    await collect(`/build?root=${encodeURIComponent('ספר')}`, async (user) => {
      await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
      await user.click(await screen.findByRole('button', { name: /^Forms:/ }));
      await screen.findByRole('link', { name: 'How these forms work' });
    });

    expect([...used].sort()).toEqual(
      [...BINYANIM.map((b) => `binyan-${b.id}`), 'build-a-word', 'noun-forms', 'noun-patterns', 'plain-spelling', 'weak-roots', 'what-is-a-root'].sort(),
    );

    await renderApp('/help');
    for (const id of used) {
      const el = document.getElementById(id);
      expect(el, id).not.toBeNull();
      expect(el?.closest('.help-page'), id).not.toBeNull();
    }
  });
});
