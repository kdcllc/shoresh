// The Hebrew keyboard on the six wired fields, through the real app: the button, the panel, typing
// with keys, Backspace and `inputmode`. The keyboard's own behaviour is tested in
// components/HebrewKeyboard.test.tsx; here only the wiring is. No network: the Pealim client is faked.

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { addWord, db, ensureDefaultLearner, listWords } from '../data/db';
import type { PealimResult } from '../domain/api';
import { formatRoot } from '../domain/roots';
import type { WordInput } from '../domain/types';
import { ROOT_ERROR } from './words/WordForm';

const lookUp = vi.hoisted(() => vi.fn<(word: string) => Promise<PealimResult>>());

vi.mock('../data/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/apiClient')>();
  return { ...actual, api: { ...actual.api, lookUpPealim: (word: string) => lookUp(word) } };
});

const SEFER = 'סֵפֶר'; // book, with niqqud
const KATAV = 'כָּתַב';
const BAD_ROOT = 'Type a root of 3 or 4 Hebrew letters';

beforeEach(async () => {
  lookUp.mockReset();
  lookUp.mockImplementation((word) => Promise.resolve({ word, matches: [], others: [] }));
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.restoreAllMocks();
});

type User = ReturnType<typeof userEvent.setup>;

/** Renders the app and waits until it has loaded the learner, so no read is left running at the end. */
async function renderApp(path: string): Promise<User> {
  const user = userEvent.setup();
  render(<App router="memory" initialPath={path} />);
  await within(screen.getByRole('banner')).findByText(/^[^…]+$/, { selector: 'bdi' });
  return user;
}

function word(hebrew: string, english: string): WordInput {
  return { hebrew, english, partOfSpeech: 'noun', tags: [] };
}

const toggleOf = (name: string) => screen.getByRole('button', { name: `Hebrew keyboard: ${name}` });
const key = (name: string) => screen.getByRole('button', { name });
const panels = () => screen.queryAllByRole('group', { name: 'Hebrew keyboard' });

interface FieldCase {
  name: string;
  path: string;
  /** The button's name ends with this. */
  label: string;
  /** Finds the field once the page is shown (after `before`). */
  field: () => HTMLInputElement | HTMLTextAreaElement;
  /** Runs before the app renders (the Words search shows only when there are words). */
  seed?: () => Promise<void>;
  before?: (user: User) => Promise<void>;
}

async function oneWord() {
  const me = await ensureDefaultLearner();
  await addWord(me.id, word(SEFER, 'book'));
}

const openMore = async (user: User) => {
  await user.click(await screen.findByText('More details'));
};

const FIELDS: FieldCase[] = [
  {
    name: 'Words search',
    path: '/',
    label: 'Search',
    field: () => screen.getByRole('searchbox', { name: 'Search' }),
    seed: oneWord,
    before: async () => {
      await screen.findByRole('searchbox', { name: 'Search' });
    },
  },
  { name: 'Roots search', path: '/roots', label: 'Find a root', field: () => screen.getByLabelText('Find a root', { selector: 'input' }) },
  { name: 'Build root', path: '/build', label: 'Root', field: () => screen.getByLabelText('Root', { selector: 'input' }) },
  { name: 'Word form Hebrew', path: '/words/new', label: 'Hebrew', field: () => screen.getByLabelText('Hebrew', { selector: 'input' }) },
  {
    name: 'Word form Root',
    path: '/words/new',
    label: 'Root',
    field: () => screen.getByLabelText('Root', { selector: 'input' }),
    before: openMore,
  },
  { name: 'Pealim box', path: '/words/import', label: 'Words to look up', field: () => screen.getByLabelText('Words to look up', { selector: 'textarea' }) },
];

describe.each(FIELDS)('the keyboard on $name', ({ path, label, field, seed, before }) => {
  async function setup() {
    await seed?.();
    const user = await renderApp(path);
    if (before) await before(user);
    return user;
  }

  it('has a named button that opens the panel and closes it again', async () => {
    const user = await setup();
    const toggle = toggleOf(label);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(panels()).toHaveLength(0);

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(panels()).toHaveLength(1);
    expect(toggle).toHaveAttribute('aria-controls', panels()[0]?.id);

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(panels()).toHaveLength(0);
  });

  it('types into this field with a key and removes it with backspace', async () => {
    const user = await setup();
    expect(field().value).toBe('');
    await user.click(toggleOf(label));
    await user.click(key('alef'));
    await user.click(key('bet'));
    expect(field().value).toBe('אב');
    await user.click(key('backspace'));
    expect(field().value).toBe('א');
    await user.click(key('backspace'));
    expect(field().value).toBe('');
  });

  it('sets inputmode="none" only while the keyboard is open', async () => {
    const user = await setup();
    expect(field()).not.toHaveAttribute('inputmode');
    await user.click(toggleOf(label));
    expect(field()).toHaveAttribute('inputmode', 'none');
    await user.click(toggleOf(label));
    expect(field()).not.toHaveAttribute('inputmode');
  });
});

describe('Build words', () => {
  it('builds the root typed with keys', async () => {
    const user = await renderApp('/build');
    await user.click(toggleOf('Root'));
    await user.click(key('kaf'));
    await user.click(key('tav'));
    await user.click(key('bet'));
    expect(screen.getByLabelText('Root', { selector: 'input' })).toHaveValue('כתב');
    await user.click(screen.getByRole('button', { name: 'Build' }));
    expect(await screen.findByRole('heading', { level: 2, name: formatRoot('כתב') })).toBeInTheDocument();
    expect(screen.queryByText(BAD_ROOT)).toBeNull();
  });

  it('clears an error shown before as soon as a key is pressed', async () => {
    const user = await renderApp('/build');
    await user.click(screen.getByRole('button', { name: 'Build' }));
    expect(await screen.findByText(BAD_ROOT)).toBeInTheDocument();

    await user.click(toggleOf('Root'));
    expect(screen.getByText(BAD_ROOT)).toBeInTheDocument();
    await user.click(key('alef'));
    expect(screen.queryByText(BAD_ROOT)).toBeNull();
    expect(screen.getByLabelText('Root', { selector: 'input' })).not.toHaveAttribute('aria-invalid', 'true');
  });
});

describe('Roots search', () => {
  it('clears the "not a Hebrew root" error as soon as a key is pressed', async () => {
    const user = await renderApp('/roots');
    await user.click(screen.getByLabelText('Find a root', { selector: 'input' }));
    await user.keyboard('x');
    await user.click(screen.getByRole('button', { name: 'Find root' }));
    expect(await screen.findByText('That is not a Hebrew root')).toBeInTheDocument();

    await user.click(toggleOf('Find a root'));
    expect(screen.getByText('That is not a Hebrew root')).toBeInTheDocument();
    await user.click(key('alef'));
    expect(screen.queryByText('That is not a Hebrew root')).toBeNull();
  });
});

describe('Words search', () => {
  it('filters the list with keys', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, word(KATAV, 'he wrote'));
    await addWord(me.id, word(SEFER, 'book'));
    const user = await renderApp('/');
    expect(await screen.findByText('2 words')).toBeInTheDocument();

    await user.click(toggleOf('Search'));
    await user.click(key('samekh'));
    await user.click(key('pe'));
    await user.click(key('resh'));

    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveValue('ספר');
    await waitFor(() => expect(document.querySelectorAll('.word-list .word-hebrew')).toHaveLength(1));
    expect(document.querySelector('.word-list .word-hebrew')?.textContent).toBe(SEFER);
    expect(screen.getByText('book')).toBeInTheDocument();
    expect(screen.queryByText('he wrote')).toBeNull();
  });
});

describe('Word form', () => {
  it('saves a word typed with keys, niqqud included, exactly as typed', async () => {
    const user = await renderApp('/words/new');
    await user.click(toggleOf('Hebrew'));
    await user.click(key('Niqqud'));
    await user.click(key('samekh'));
    await user.click(key('tsere'));
    await user.click(key('pe'));
    await user.click(key('segol'));
    await user.click(key('resh'));
    expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveValue(SEFER);

    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('1 word')).toBeInTheDocument();
    const me = await ensureDefaultLearner();
    const [saved] = await listWords(me.id);
    expect(saved?.hebrew).toBe(SEFER);
    expect(saved?.hebrew).toHaveLength(5);
  });

  it('closes the keyboard of one field when the other opens', async () => {
    const user = await renderApp('/words/new');
    await openMore(user);
    await user.click(toggleOf('Hebrew'));
    expect(toggleOf('Hebrew')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveAttribute('inputmode', 'none');

    await user.click(toggleOf('Root'));
    expect(toggleOf('Root')).toHaveAttribute('aria-expanded', 'true');
    expect(toggleOf('Hebrew')).toHaveAttribute('aria-expanded', 'false');
    expect(panels()).toHaveLength(1);
    expect(screen.getByLabelText('Hebrew', { selector: 'input' })).not.toHaveAttribute('inputmode');
    expect(screen.getByLabelText('Root', { selector: 'input' })).toHaveAttribute('inputmode', 'none');

    await user.click(toggleOf('Hebrew'));
    expect(toggleOf('Root')).toHaveAttribute('aria-expanded', 'false');
    expect(toggleOf('Hebrew')).toHaveAttribute('aria-expanded', 'true');
    expect(panels()).toHaveLength(1);
  });

  it('shows no root error while the first key is pressed, and shows it on moving to another field', async () => {
    const user = await renderApp('/words/new');
    await openMore(user);
    const root = screen.getByLabelText('Root', { selector: 'input' });
    expect(root).toHaveValue('');

    await user.click(root);
    expect(root).toHaveFocus();
    await user.click(toggleOf('Root'));
    await user.click(key('alef'));
    expect(root).toHaveValue('א');
    // Let any pending blur check run before asserting that nothing was shown.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText(ROOT_ERROR)).toBeNull();

    await user.click(screen.getByLabelText('English', { selector: 'input' }));
    expect(await screen.findByText(ROOT_ERROR)).toBeInTheDocument();
  });

  it('counts a release over the panel as the end of a press on the keyboard button', async () => {
    const user = await renderApp('/words/new');
    await openMore(user);
    const root = screen.getByLabelText('Root', { selector: 'input' });
    await user.click(root);
    await user.click(toggleOf('Root'));
    await user.click(key('alef'));
    // Pressed on the button, released over the panel (which stops the event below window).
    fireEvent.mouseDown(toggleOf('Root'));
    fireEvent.mouseUp(screen.getByRole('group', { name: 'Hebrew keyboard' }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await user.click(screen.getByLabelText('English', { selector: 'input' }));
    expect(await screen.findByText(ROOT_ERROR)).toBeInTheDocument();
  });
});

describe('Pealim box', () => {
  it('adds a line with New line and looks nothing up', async () => {
    const user = await renderApp('/words/import');
    const box = screen.getByLabelText('Words to look up', { selector: 'textarea' });
    await user.click(toggleOf('Words to look up'));
    await user.click(key('alef'));
    await user.click(key('new line'));
    await user.click(key('bet'));
    expect(box).toHaveValue('א\nב');
    expect(lookUp).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('has no New line key on a single-line field', async () => {
    await oneWord();
    const user = await renderApp('/');
    await screen.findByRole('searchbox', { name: 'Search' });
    await user.click(toggleOf('Search'));
    expect(screen.queryByRole('button', { name: 'new line' })).toBeNull();
  });
});

describe('fields left out', () => {
  it('Word form English and Notes have no keyboard button', async () => {
    const user = await renderApp('/words/new');
    await openMore(user);
    const buttons = screen.getAllByRole('button', { name: /^Hebrew keyboard:/ }).map((b) => b.textContent);
    expect(buttons).toEqual(['Hebrew keyboard: Hebrew', 'Hebrew keyboard: Root']);
    for (const name of ['English', 'Notes']) {
      const box = screen.getByLabelText(name, { selector: name === 'Notes' ? 'textarea' : 'input' });
      const group = box.closest('.field') as HTMLElement;
      expect(within(group).queryByRole('button', { name: /Hebrew keyboard/ })).toBeNull();
    }
  });

  it('the paste-import box has no keyboard button', async () => {
    const user = await renderApp('/words/import');
    await user.click(await screen.findByRole('tab', { name: 'Paste or file' }));
    const box = screen.getByLabelText('Paste words', { selector: 'textarea' });
    expect(within(box.closest('.field') as HTMLElement).queryByRole('button', { name: /Hebrew keyboard/ })).toBeNull();
    expect(screen.queryAllByRole('button', { name: /^Hebrew keyboard:/ })).toHaveLength(0);
  });

  it('the story word filter has no keyboard button', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, word(SEFER, 'book'));
    await renderApp('/stories');
    expect(await screen.findByRole('searchbox', { name: 'Filter words' })).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: /^Hebrew keyboard:/ })).toHaveLength(0);
  });
});
