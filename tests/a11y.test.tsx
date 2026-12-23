// Accessibility rules every screen must keep, checked on the real <App router="memory" />
// at every route, with seeded data and with none (fake-indexeddb, tests/setup.ts).
// Each route first waits for its real content, so no check can pass on a loading screen.
// No network: nothing here fetches.

import { cleanup, fireEvent, queryAllByRole, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import appSource from '../src/App.tsx?raw';
import { addLearner, addWord, db, ensureDefaultLearner, saveStory, setSetting } from '../src/data/db';
import type { Story, WordInput } from '../src/domain/types';
import { GUIDE_SEEN_KEY } from '../src/features/welcome/GuidePage';
import { openAccountMenu } from './helpers/accountMenu';
import { FakeServer } from './helpers/fakeServer';

// Small fixed forms, so these checks do not depend on the engine.
vi.mock('../src/domain/morphology/nounForms', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/domain/morphology/nounForms')>()),
  inflectNoun: ({ hebrew }: { hebrew: string }) =>
    hebrew === 'סֵפֶר'
      ? { plural: 'סְפָרִים', forms: { 's.construct': { hebrew: 'סֵפֶר', rules: ['strong.template'] }, 's.1s': { hebrew: 'סִפְרִי', rules: ['strong.template'] }, 'p.1s': { hebrew: 'סְפָרַי', rules: ['strong.template'] } } }
      : null,
}));

// Original test words with full niqqud.
const KATAV = 'כָּתַב'; // he wrote (seed verb of the root כתב)
const BAYIT = 'בַּיִת'; // house (noun)
const SEFER = 'סֵפֶר'; // book (noun)
const ROOT_URL = '/roots/כתב';

const HEBREW_LETTER = /[\u0590-\u05FF]/;
const SUFFIX = ' · Shoresh';
const NO_WORDS = 'No words yet. Add the words you learned today.';
const NO_ROOTS = 'No roots yet. Give a word a root and it shows here.';

type Mode = 'seeded' | 'empty';

interface Ctx {
  /** Id of a stored word (seeded mode); a made-up one when empty. */
  wordId: string;
}

interface Route {
  name: string;
  /** The path as written in the route table of src/App.tsx (buildRoutes). */
  pattern: string;
  path: (ctx: Ctx) => string;
  /** Waits until the screen shows its real content for `mode`. */
  ready: (mode: Mode) => Promise<void>;
  /** True when the screen shows Hebrew in this mode, so the Hebrew check has something to examine. */
  hebrew: (mode: Mode) => boolean;
}

/** Opens the notice of guessed details and waits for its controls, so the labelled choices are checked too. */
async function openGuessNotice() {
  const summary = await screen.findByRole('button', { name: /^Shoresh guessed \d+ details? for/ });
  if (summary.getAttribute('aria-expanded') !== 'true') fireEvent.click(summary);
  await waitFor(() => expect(summary.getAttribute('aria-expanded')).toBe('true'));
  expect(within(screen.getByRole('region', { name: 'Guessed details' })).getAllByRole('combobox').length).toBeGreaterThan(0);
}

const either = (seeded: () => Promise<unknown>, empty: () => Promise<unknown>) => async (mode: Mode) => {
  await (mode === 'seeded' ? seeded() : empty());
};

const ROUTES: Route[] = [
  {
    name: '/',
    pattern: '/',
    path: () => '/',
    ready: either(
      () => screen.findByText('3 words'),
      () => screen.findByText(NO_WORDS),
    ),
    hebrew: (m) => m === 'seeded',
  },
  {
    name: '/words/new',
    pattern: '/words/new',
    path: () => '/words/new',
    ready: async () => {
      await screen.findByRole('textbox', { name: 'Hebrew' });
    },
    hebrew: () => false,
  },
  {
    name: '/words/import',
    pattern: '/words/import',
    path: () => '/words/import',
    ready: async () => {
      await screen.findByRole('textbox', { name: 'Words to look up' });
    },
    hebrew: () => false,
  },
  {
    name: '/words/import (Paste or file tab)',
    pattern: '/words/import',
    path: () => '/words/import',
    ready: async () => {
      fireEvent.click(await screen.findByRole('tab', { name: 'Paste or file' }));
      await screen.findByRole('textbox', { name: 'Paste words' });
    },
    hebrew: () => false,
  },
  {
    name: '/words/:id',
    pattern: '/words/:id',
    path: (ctx) => `/words/${ctx.wordId}`,
    ready: either(
      async () => {
        expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(KATAV);
      },
      () => screen.findByRole('heading', { level: 1, name: 'Word not found' }),
    ),
    hebrew: (m) => m === 'seeded',
  },
  {
    name: '/review',
    pattern: '/review',
    path: () => '/review',
    ready: either(
      async () => {
        await screen.findByText('1 of 6');
        // The first card may ask in English: show the answer, so its Hebrew and the grades are checked.
        fireEvent.click(screen.getByRole('button', { name: 'Show answer' }));
        await screen.findByRole('group', { name: 'Grade' });
      },
      () => screen.findByText('Nothing to review right now.'),
    ),
    hebrew: (m) => m === 'seeded',
  },
  {
    name: '/roots',
    pattern: '/roots',
    path: () => '/roots',
    ready: either(
      () => screen.findByRole('list', { name: 'Your roots' }),
      () => screen.findByText(NO_ROOTS),
    ),
    hebrew: () => true,
  },
  {
    name: '/roots/:root',
    pattern: '/roots/:root',
    path: () => ROOT_URL,
    ready: either(
      async () => {
        await screen.findByRole('list', { name: 'Your words' });
        await screen.findAllByRole('button', { name: 'Add to my words' });
      },
      async () => {
        await screen.findByText('None of your words has this root yet.');
        await screen.findAllByRole('button', { name: 'Add to my words' });
      },
    ),
    hebrew: () => true,
  },
  {
    name: '/build (built-in words)',
    pattern: '/build',
    path: () => '/build?root=כתב',
    ready: async () => {
      await screen.findByRole('tab', { name: 'Verbs' });
      await screen.findAllByText('Built-in word');
    },
    hebrew: () => true,
  },
  {
    name: '/build (Verbs tab)',
    pattern: '/build',
    path: () => '/build?root=שבר&binyan=piel',
    ready: async () => {
      await screen.findByRole('tab', { name: 'Verbs' });
      await openGuessNotice();
    },
    hebrew: () => true,
  },
  {
    name: '/build (Nouns tab)',
    pattern: '/build',
    path: () => '/build?root=שבר',
    ready: async () => {
      fireEvent.click(await screen.findByRole('tab', { name: 'Nouns' }));
      await screen.findByRole('tabpanel', { name: 'Nouns' });
      await openGuessNotice();
    },
    hebrew: () => true,
  },
  {
    name: '/build (Nouns tab, forms of a noun open)',
    pattern: '/build',
    path: () => '/build?root=ספר',
    ready: async () => {
      fireEvent.click(await screen.findByRole('tab', { name: 'Nouns' }));
      fireEvent.click(await screen.findByRole('button', { name: /^Forms:/ }));
      fireEvent.click(await screen.findByRole('button', { name: /^Why\? סִפְרִי/ }));
      await screen.findAllByRole('button', { name: /^Add סְפָרַי/ });
    },
    hebrew: () => true,
  },
  {
    name: '/stories (Build)',
    pattern: '/stories',
    path: () => '/stories',
    ready: either(
      () => screen.findByText('(3 selected)'),
      () => screen.findByText('You have no words yet.'),
    ),
    hebrew: (m) => m === 'seeded',
  },
  {
    name: '/stories?tab=ai',
    pattern: '/stories',
    path: () => '/stories?tab=ai',
    ready: async (mode) => {
      await screen.findByRole('heading', { level: 2, name: 'Use an AI chat' });
      if (mode === 'seeded') await screen.findByText('(3 selected)');
      else await screen.findByText('You have no words yet.');
    },
    hebrew: (m) => m === 'seeded',
  },
  {
    name: '/stories?tab=saved',
    pattern: '/stories',
    path: () => '/stories?tab=saved',
    ready: either(
      () => screen.findByRole('list', { name: 'Saved stories' }),
      () => screen.findByText('No saved stories yet.'),
    ),
    hebrew: () => false,
  },
  {
    name: '/guide',
    pattern: '/guide',
    path: () => '/guide',
    ready: async () => {
      await screen.findByRole('heading', { level: 2, name: 'Install the app and use it offline' });
    },
    hebrew: () => true,
  },
  {
    name: '/help',
    pattern: '/help',
    path: () => '/help',
    ready: async () => {
      await screen.findByRole('heading', { level: 2, name: 'What the labels mean' });
    },
    hebrew: () => true,
  },
  {
    name: '/settings',
    pattern: '/settings',
    path: () => '/settings',
    ready: async (mode) => {
      await screen.findByRole('heading', { level: 2, name: 'Learners' });
      if (mode === 'seeded') await within(await openAccountMenu()).findByRole('option', { name: 'Wife' });
    },
    hebrew: () => true,
  },
  {
    name: '/admin',
    pattern: '/admin',
    path: () => '/admin',
    ready: async () => {
      await screen.findByText('There is nothing at this address.');
    },
    hebrew: () => false,
  },
  {
    name: '/admin/accounts/:id',
    pattern: '/admin/accounts/:id',
    path: () => '/admin/accounts/abc',
    ready: async () => {
      await screen.findByText('There is nothing at this address.');
    },
    hebrew: () => false,
  },
  {
    name: '* (not found)',
    pattern: '*',
    path: () => '/no/such/page',
    ready: async () => {
      await screen.findByText('There is nothing at this address.');
    },
    hebrew: () => false,
  },
];

const routeNamed = (name: string): Route => {
  const found = ROUTES.find((r) => r.name === name);
  if (!found) throw new Error(`no route named "${name}" in ROUTES`);
  return found;
};

function input(hebrew: string, english: string, overrides: Partial<WordInput> = {}): WordInput {
  return { hebrew, english, partOfSpeech: 'noun', tags: [], ...overrides };
}

/** Three words (a verb with a root, two nouns), two learners and a saved story. */
async function seed(): Promise<Ctx> {
  const me = await ensureDefaultLearner();
  await addLearner('Wife');
  // Both learners are created in the same millisecond: pin who is active.
  await setSetting('activeLearnerId', me.id);
  const verb = await addWord(
    me.id,
    input(KATAV, 'to write', {
      partOfSpeech: 'verb',
      root: 'כתב',
      binyan: 'paal',
      transliteration: 'katav',
      source: 'Pealim',
      tags: ['school'],
      notes: 'Seed verb',
    }),
  );
  await addWord(me.id, input(BAYIT, 'house', { gender: 'masculine', transliteration: 'bayit' }));
  await addWord(me.id, input(SEFER, 'book', { gender: 'masculine' }));
  const story: Story = {
    id: 'story-1',
    learnerId: me.id,
    title: 'David and the house',
    lines: [{ hebrew: `יֵשׁ לְדָוִד ${BAYIT}.`, english: 'David has a house.', wordIds: [], marks: [BAYIT] }],
    wordIds: [],
    source: 'template',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  await saveStory(story);
  return { wordId: verb.id };
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  document.title = '';
});

afterEach(() => {
  cleanup();
});

// --- the checks: each returns one message per problem, naming the element ---

function describeEl(el: Element): string {
  const id = el.id ? `#${el.id}` : '';
  const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
  return `<${el.tagName.toLowerCase()}${id}${cls}>${(el.textContent ?? '').trim().slice(0, 30)}`;
}

function headingProblems(): string[] {
  const count = document.querySelectorAll('h1').length;
  return count === 1 ? [] : [`expected exactly one h1, found ${count}`];
}

function landmarkProblems(): string[] {
  const problems: string[] = [];
  const mains = document.querySelectorAll('main');
  if (mains.length !== 1) problems.push(`expected exactly one main, found ${mains.length}`);
  else if (mains[0]?.id !== 'main') problems.push(`main has id "${mains[0]?.id ?? ''}", expected "main"`);
  const skip = document.querySelector('a.skip-link');
  if (!skip) problems.push('no skip link');
  else {
    if (skip.getAttribute('href') !== '#main') problems.push(`skip link goes to "${skip.getAttribute('href')}"`);
    if (!(skip.textContent ?? '').trim()) problems.push('skip link has no name');
  }
  return problems;
}

function titleProblems(): string[] {
  const title = document.title;
  if (!title.endsWith(SUFFIX)) return [`title "${title}" does not end with "${SUFFIX}"`];
  return title.length > SUFFIX.length ? [] : ['title has nothing before the suffix'];
}

const CONTROL_ROLES = ['textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'button', 'link', 'tab', 'switch', 'spinbutton', 'slider', 'listbox'];

/** Every element in the page, hidden or not, whose accessible name has a non-space character. */
function namedElements(): Set<Element> {
  const named = new Set<Element>();
  for (const role of CONTROL_ROLES) {
    for (const el of queryAllByRole(document.body, role, { hidden: true, name: /\S/ })) named.add(el);
  }
  return named;
}

/** Input types with no ARIA role, which the role queries above cannot see. */
const ROLELESS_INPUT_TYPES = new Set(['file', 'password', 'date', 'time', 'datetime-local', 'month', 'week', 'color']);

function hasName(el: Element, named: Set<Element>): boolean {
  if (named.has(el)) return true;
  // An input with no ARIA role (file, password, date...) has no match above: read its name by hand.
  if (el instanceof HTMLInputElement && ROLELESS_INPUT_TYPES.has(el.type)) {
    const byIds = (el.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent ?? '');
    return (
      (el.getAttribute('aria-label') ?? '').trim() !== '' ||
      byIds.some((t) => t.trim() !== '') ||
      Array.from(el.labels ?? []).some((l) => (l.textContent ?? '').trim() !== '')
    );
  }
  return false;
}

function nameProblems(): { problems: string[]; checked: number } {
  const controls = Array.from(
    document.querySelectorAll('input:not([type="hidden"]), select, textarea, button, a[href]'),
  );
  const named = namedElements();
  const problems = controls.filter((el) => !hasName(el, named)).map((el) => `${describeEl(el)} has no accessible name`);
  return { problems, checked: controls.length };
}

function idProblems(): string[] {
  const seen = new Map<string, number>();
  for (const el of document.querySelectorAll('[id]')) seen.set(el.id, (seen.get(el.id) ?? 0) + 1);
  return Array.from(seen)
    .filter(([, n]) => n > 1)
    .map(([id, n]) => `id "${id}" is used ${n} times`);
}

function referenceProblems(): { problems: string[]; checked: number } {
  const problems: string[] = [];
  let checked = 0;
  for (const attr of ['aria-controls', 'aria-labelledby', 'aria-describedby']) {
    for (const el of document.querySelectorAll(`[${attr}]`)) {
      for (const id of (el.getAttribute(attr) ?? '').split(/\s+/).filter(Boolean)) {
        checked += 1;
        if (!document.getElementById(id)) problems.push(`${describeEl(el)} has ${attr}="${id}" but no element has that id`);
      }
    }
  }
  return { problems, checked };
}

/** True when `node` sits in an element where Hebrew text is allowed. */
function hebrewAllowed(node: Node): { allowed: boolean; marked: boolean } {
  let marked = false;
  for (let el = node.parentElement; el; el = el.parentElement) {
    if (el.getAttribute('lang') === 'he' && el.getAttribute('dir') === 'rtl') return { allowed: true, marked: true };
    const tag = el.tagName.toLowerCase();
    if (tag === 'bdi' || tag === 'option' || tag === 'textarea' || el.getAttribute('dir') === 'auto') {
      marked = true;
      return { allowed: true, marked };
    }
  }
  return { allowed: false, marked };
}

function hebrewProblems(): { problems: string[]; marked: number } {
  const problems: string[] = [];
  let marked = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? '';
    if (!HEBREW_LETTER.test(text)) continue;
    const { allowed } = hebrewAllowed(node);
    if (allowed) marked += 1;
    else problems.push(`Hebrew "${text.trim().slice(0, 30)}" is outside lang="he" dir="rtl" in ${describeEl(node.parentElement as Element)}`);
  }
  return { problems, marked };
}

describe.each<Mode>(['seeded', 'empty'])('accessibility rules, %s data', (mode) => {
  it.each(ROUTES)('$name', async (route) => {
    const ctx: Ctx = mode === 'seeded' ? await seed() : { wordId: 'no-such-word' };
    render(<App router="memory" initialPath={route.path(ctx)} />);
    await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
    await route.ready(mode);
    // The title is set after the first paint; wait for any title, then check it.
    await waitFor(() => expect(document.title).not.toBe(''));

    const names = nameProblems();
    const refs = referenceProblems();
    const hebrew = hebrewProblems();
    // The screen has something to check: the nav alone has five links and the page has references.
    expect(names.checked).toBeGreaterThan(5);
    if (route.hebrew(mode)) expect(hebrew.marked).toBeGreaterThan(0);

    expect({
      headings: headingProblems(),
      landmarks: landmarkProblems(),
      title: titleProblems(),
      names: names.problems,
      ids: idProblems(),
      references: refs.problems,
      hebrew: hebrew.problems,
    }).toEqual({ headings: [], landmarks: [], title: [], names: [], ids: [], references: [], hebrew: [] });
  });
});

describe('the open account panel', () => {
  async function checkPanel(): Promise<void> {
    const names = nameProblems();
    const refs = referenceProblems();
    // The pill's aria-controls is among the references.
    expect(refs.checked).toBeGreaterThan(0);
    expect({ names: names.problems, ids: idProblems(), references: refs.problems, hebrew: hebrewProblems().problems }).toEqual({
      names: [],
      ids: [],
      references: [],
      hebrew: [],
    });
  }

  it('keeps the rules without accounts', async () => {
    await seed();
    render(<App router="memory" />);
    await screen.findByText('3 words');
    await openAccountMenu();
    await checkPanel();
  });

  it('keeps the rules with accounts, with the email, Sign out and the confirmation', async () => {
    const server = new FakeServer();
    const device = server.device('phone');
    await setSetting(GUIDE_SEEN_KEY, true);
    render(<App router="memory" account="required" api={device.api} />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Email' }), { target: { value: 'learner@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send me a code' }));
    const code = await screen.findByRole('textbox', { name: 'Code' });
    fireEvent.change(code, { target: { value: server.codeFor('learner@example.com') } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await within(await screen.findByRole('banner')).findByText('Me', { selector: 'bdi' });
    await openAccountMenu();
    await checkPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('dialog', { name: 'Sign out?' });
    await checkPanel();
    expect(server.errors).toEqual([]);
  });
});

describe('the checks have something to check', () => {
  it('finds aria references (tabs and their panels) on a seeded Stories screen', async () => {
    await seed();
    render(<App router="memory" initialPath="/stories" />);
    await routeNamed('/stories (Build)').ready('seeded');
    const refs = referenceProblems();
    expect(refs.checked).toBeGreaterThanOrEqual(6);
    expect(refs.problems).toEqual([]);
  });
});

describe('the name check reads inputs that have no ARIA role', () => {
  const problemsFor = (html: string) => {
    document.body.innerHTML = html;
    return nameProblems();
  };
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it.each(['password', 'date'])('accepts a %s input named by a label, aria-label or aria-labelledby', (type) => {
    const r = problemsFor(
      `<label for="a">Secret</label><input id="a" type="${type}">` +
        `<label>Wrapped <input type="${type}"></label>` +
        `<input type="${type}" aria-label="Direct">` +
        `<span id="n">By id</span><input type="${type}" aria-labelledby="n">`,
    );
    expect(r.problems).toEqual([]);
    expect(r.checked).toBe(4);
  });

  it.each(['password', 'date'])('reports an unlabelled %s input, and one whose label is blank', (type) => {
    const r = problemsFor(`<input id="p" class="bare" type="${type}"><label for="q"> </label><input id="q" type="${type}">`);
    expect(r.problems).toEqual([`<input#p.bare> has no accessible name`, `<input#q> has no accessible name`]);
  });
});

describe('the route list matches the route table of src/App.tsx', () => {
  /** Paths of page('/x', ...) and plain { path: '/x' } routes, in any quotes; a path that is not a literal gives its expression, so it is reported too. */
  const pathsIn = (source: string) =>
    Array.from(source.matchAll(/(?:\bpage\(|\bpath["']?\s*:(?!\s*string\b))\s*(?:(["'`])(.*?)\1|([^\s,)}]+))/g), (m) => m[2] ?? m[3] ?? '');
  const tablePaths = pathsIn(appSource);

  it('reads a path however the table writes it', () => {
    const table = ["page('/a', 'A', <A />),", 'page("/b", "B", <B />),', 'page(`/c`, "C", <C />),', "page(\n  '/d',", "{ path: '/e', element: <E /> },", '{ "path": "/f" },', 'page(G_PATH, "G", <G />),'];
    expect(pathsIn(table.join('\n'))).toEqual(['/a', '/b', '/c', '/d', '/e', '/f', 'G_PATH']);
    expect(pathsIn('const page = (path: string, title: string) => ({ path, title });')).toEqual([]);
  });

  it('reads the table (a positive control)', () => {
    expect(tablePaths.length).toBeGreaterThanOrEqual(10);
    expect(tablePaths).toContain('/words/:id');
  });

  it('has a route for every path in the table, and none for a path the table lacks', () => {
    const listed = new Set(ROUTES.map((r) => r.pattern));
    expect(tablePaths.filter((p) => !listed.has(p)).map((p) => `${p} is in src/App.tsx but not in ROUTES`)).toEqual([]);
    expect([...listed].filter((p) => !tablePaths.includes(p)).map((p) => `${p} is in ROUTES but not in src/App.tsx`)).toEqual([]);
  });

  it('looks a route up by name, and fails loudly on an unknown one', () => {
    expect(routeNamed('/stories (Build)').pattern).toBe('/stories');
    expect(() => routeNamed('/nope')).toThrow('no route named "/nope"');
  });
});
