import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import * as dbModule from '../../data/db';
import { addWord, db, ensureDefaultLearner, listWords } from '../../data/db';
import { pealimSearchUrl } from '../../domain/roots';
import { ROOT_FAMILIES } from '../../domain/seed';
import type { WordInput } from '../../domain/types';

// Original test words with full niqqud.
const KATAV = 'כָּתַב'; // he wrote (seed verb of כתב)
const MIKHTAV = 'מִכְתָּב'; // letter (seed noun of כתב)
const SEFER = 'סֵפֶר'; // book

beforeEach(async () => {
  await db.delete();
  await db.open();
});

function input(hebrew: string, english: string, overrides: Partial<WordInput> = {}): WordInput {
  return { hebrew, english, partOfSpeech: 'noun', tags: [], ...overrides };
}

async function renderAt(path: string) {
  const user = userEvent.setup();
  render(<App router="memory" initialPath={path} />);
  await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
  return user;
}

/** The list item in "Words from this root" whose Hebrew is exactly `hebrew`. */
function seedItem(hebrew: string): HTMLElement {
  const list = screen.getByRole('list', { name: 'Words from this root' });
  const item = within(list)
    .getAllByRole('listitem')
    .find((li) => li.querySelector('.seed-hebrew')?.textContent === hebrew);
  if (!item) throw new Error(`no seed item for ${hebrew}`);
  return item;
}

describe('RootsPage', () => {
  it("lists the learner's roots with formatRoot, word counts and links", async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(KATAV, 'to write', { partOfSpeech: 'verb', root: 'כתב' }));
    await addWord(me.id, input(MIKHTAV, 'letter', { root: 'כ.ת.ב' }));
    await addWord(me.id, input(SEFER, 'book', { root: 'ספר' }));
    await addWord(me.id, input('שָׁלוֹם', 'hello'));
    await renderAt('/roots');

    const list = await screen.findByRole('list', { name: 'Your roots' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual(['כ־ת־ב2 words', 'ס־פ־ר1 word']);
    const first = within(items[0] as HTMLElement).getByRole('link');
    expect(decodeURI(first.getAttribute('href') ?? '')).toBe('/roots/כתב');
    expect(within(first).getByText('כ־ת־ב')).toHaveAttribute('lang', 'he');
    expect(within(first).getByText('כ־ת־ב')).toHaveAttribute('dir', 'rtl');
  });

  it('shows an empty message when the learner has no roots', async () => {
    await renderAt('/roots');
    expect(await screen.findByText('No roots yet. Give a word a root and it shows here.')).toBeInTheDocument();
  });

  it('lists every seed family in the Root list with its meaning and link', async () => {
    await renderAt('/roots');
    const list = screen.getByRole('list', { name: 'Root list' });
    const links = within(list).getAllByRole('link');
    expect(links).toHaveLength(ROOT_FAMILIES.length);
    const katav = links.find((a) => decodeURI(a.getAttribute('href') ?? '') === '/roots/כתב');
    expect(katav).toBeDefined();
    expect(within(katav as HTMLElement).getByText('כ־ת־ב')).toHaveAttribute('lang', 'he');
    expect(within(katav as HTMLElement).getByText('writing')).toBeInTheDocument();
  });

  it('the search box accepts any parseRoot form and opens that root', async () => {
    const user = await renderAt('/roots');
    await user.type(screen.getByLabelText('Find a root'), 'כ.תָ.ב');
    await user.click(screen.getByRole('button', { name: 'Find root' }));

    expect(await screen.findByRole('heading', { level: 2, name: 'כ־ת־ב' })).toBeInTheDocument();
    expect(screen.getByText('writing')).toBeInTheDocument();
  });

  it('the search box rejects input that is not a root', async () => {
    const user = await renderAt('/roots');
    await user.type(screen.getByLabelText('Find a root'), 'abc');
    await user.click(screen.getByRole('button', { name: 'Find root' }));

    expect(screen.getByRole('alert')).toHaveTextContent('That is not a Hebrew root');
    expect(screen.getByRole('heading', { level: 1, name: 'Roots' })).toBeInTheDocument();
    const input = screen.getByLabelText('Find a root');
    expect(input).toHaveFocus();
    const described = (input.getAttribute('aria-describedby') ?? '').split(' ');
    expect(described).toHaveLength(2);
    expect(described.map((id) => document.getElementById(id)?.textContent)).toEqual([
      'Type 3 or 4 Hebrew letters, with or without dots, dashes or niqqud.',
      'That is not a Hebrew root',
    ]);
  });

  it('the empty state links to Add word', async () => {
    await renderAt('/roots');
    const link = await screen.findByRole('link', { name: 'Add word' });
    expect(link).toHaveAttribute('href', '/words/new');
  });

  it('the Your roots item ends with the count right after the letters', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(SEFER, 'book', { root: 'ספר' }));
    await renderAt('/roots');
    const list = await screen.findByRole('list', { name: 'Your roots' });
    expect(list).toHaveClass('root-grid');
    expect(within(list).getAllByRole('listitem')[0]?.textContent).toBe('ס־פ־ר1 word');
  });
});

describe('RootPage', () => {
  it('shows the seed family with details, the learner words and Learned marks', async () => {
    const me = await ensureDefaultLearner();
    // Typed without niqqud: still matches the seed verb by search key.
    await addWord(me.id, input('כתב', 'to write', { partOfSpeech: 'verb', root: 'כתב' }));
    await renderAt('/roots/כתב');

    expect(screen.getByRole('heading', { level: 1, name: 'Root' })).toBeInTheDocument();
    const title = screen.getByRole('heading', { level: 2, name: 'כ־ת־ב' });
    expect(title).toHaveAttribute('lang', 'he');
    expect(screen.getByText('writing')).toBeInTheDocument();

    const mine = await screen.findByRole('list', { name: 'Your words' });
    expect(within(mine).getByText('כתב')).toHaveAttribute('lang', 'he');
    expect(within(mine).getByText('to write')).toBeInTheDocument();

    // The verb: learned, with binyan and verb forms.
    const verb = seedItem(KATAV);
    await waitFor(() => expect(within(verb).getByText('Learned')).toBeInTheDocument());
    expect(within(verb).queryByRole('button', { name: 'Add to my words' })).toBeNull();
    expect(within(verb).getByText('Verb')).toBeInTheDocument();
    expect(within(verb).getByText(/Pa'al/)).toBeInTheDocument();
    expect(within(verb).getByText('פָּעַל')).toHaveAttribute('lang', 'he');
    expect(within(verb).getByText('katav')).toBeInTheDocument();
    for (const form of ['לִכְתּוֹב', 'כּוֹתֵב', 'כּוֹתֶבֶת']) {
      expect(within(verb).getByText(form)).toHaveAttribute('lang', 'he');
    }
    expect(within(verb).getByText('Infinitive')).toBeInTheDocument();
    expect(within(verb).getByText('Present, m.')).toBeInTheDocument();
    expect(within(verb).getByText('Present, f.')).toBeInTheDocument();
    expect(within(verb).getByText('Past, he')).toBeInTheDocument();

    // A noun: not learned, with pattern and gender.
    const noun = seedItem(MIKHTAV);
    expect(within(noun).queryByText('Learned')).toBeNull();
    expect(within(noun).getByRole('button', { name: 'Add to my words' })).toBeInTheDocument();
    expect(within(noun).getByText('Noun')).toBeInTheDocument();
    expect(within(noun).getByText('miCCaC')).toBeInTheDocument();
    expect(within(noun).getByText('Masculine')).toBeInTheDocument();
    expect(within(noun).getByText('letter (that you mail)')).toBeInTheDocument();
  });

  it('"Add to my words" adds the seed word with its details and marks it Learned', async () => {
    const user = await renderAt('/roots/כ־ת־ב');
    await screen.findByText('None of your words has this root yet.');

    await user.click(within(seedItem(MIKHTAV)).getByRole('button', { name: 'Add to my words' }));
    await waitFor(() => expect(within(seedItem(MIKHTAV)).getByText('Learned')).toBeInTheDocument());

    const me = await ensureDefaultLearner();
    const words = await listWords(me.id);
    expect(words).toHaveLength(1);
    expect(words[0]).toMatchObject({
      hebrew: MIKHTAV,
      english: 'letter (that you mail)',
      transliteration: 'mikhtav',
      partOfSpeech: 'noun',
      gender: 'masculine',
      pattern: 'miCCaC',
      root: 'כתב',
      tags: [],
    });
    expect(
      await db.reviews
        .where('wordId')
        .equals(words[0]?.id ?? '')
        .count(),
    ).toBe(2);
    const mine = await screen.findByRole('list', { name: 'Your words' });
    expect(within(mine).getByText(MIKHTAV)).toBeInTheDocument();
    // Other seed words are still addable.
    expect(within(seedItem(KATAV)).getByRole('button', { name: 'Add to my words' })).toBeInTheDocument();
  });

  it('adds a seed verb with its binyan and forms', async () => {
    const user = await renderAt('/roots/כתב');
    await screen.findByText('None of your words has this root yet.');
    await user.click(within(seedItem(KATAV)).getByRole('button', { name: 'Add to my words' }));
    await waitFor(() => expect(within(seedItem(KATAV)).getByText('Learned')).toBeInTheDocument());

    const me = await ensureDefaultLearner();
    const [word] = await listWords(me.id);
    expect(word).toMatchObject({
      hebrew: KATAV,
      partOfSpeech: 'verb',
      binyan: 'paal',
      root: 'כתב',
      englishPresent3s: 'writes',
      forms: { infinitive: 'לִכְתּוֹב', presentMs: 'כּוֹתֵב', presentFs: 'כּוֹתֶבֶת', past3ms: KATAV },
    });
  });

  it('links to the Pealim search for the bare root letters', async () => {
    await renderAt('/roots/כ.ת.ב');
    const link = screen.getByRole('link', { name: 'Look up on Pealim' });
    expect(link).toHaveAttribute('href', pealimSearchUrl('כתב'));
    expect(link.getAttribute('href')).toBe('https://www.pealim.com/search/?q=%D7%9B%D7%AA%D7%91');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const note = document.getElementById(link.getAttribute('aria-describedby') ?? '');
    expect(note).toHaveTextContent('Opens in a new tab');
    expect(link.querySelector('svg')).not.toBeNull();
  });

  it('has a back link and keeps each seed grammar in a Details disclosure', async () => {
    await renderAt('/roots/כתב');
    await screen.findByText('None of your words has this root yet.');
    expect(screen.getByRole('link', { name: 'All roots' })).toHaveAttribute('href', '/roots');
    const card = seedItem(KATAV);
    const details = card.querySelector('details');
    expect(details).not.toBeNull();
    expect(details?.querySelector('summary')).toHaveTextContent('Details');
    expect(details).not.toHaveAttribute('open');
    expect(details?.textContent).toContain("Pa'al");
    // The action is outside the disclosure.
    expect(within(card).getByRole('button', { name: 'Add to my words' }).closest('details')).toBeNull();
  });

  it('adding shows a toast and moves focus to the Learned badge area', async () => {
    const user = await renderAt('/roots/כתב');
    await screen.findByText('None of your words has this root yet.');
    await user.click(within(seedItem(MIKHTAV)).getByRole('button', { name: 'Add to my words' }));
    expect(await screen.findByText(MIKHTAV, { selector: '.toast bdi, .toast span[lang]' })).toBeInTheDocument();
    expect(document.querySelector('.toast')).toHaveTextContent(`Added ${MIKHTAV}`);
    await waitFor(() => expect(within(seedItem(MIKHTAV)).getByText('Learned')).toBeInTheDocument());
    await waitFor(() => expect(within(seedItem(MIKHTAV)).getByText('Learned').parentElement).toHaveFocus());
  });

  it('a word with the same letters and other niqqud is not Learned', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input('כָּתֵב', 'something else', { root: 'כתב' }));
    await renderAt('/roots/כתב');
    await screen.findByRole('list', { name: 'Your words' });
    expect(within(seedItem(KATAV)).queryByText('Learned')).toBeNull();
    expect(within(seedItem(KATAV)).getByRole('button', { name: 'Add to my words' })).toBeEnabled();
  });

  it('a saved "of" form, spelled the same, does not make the noun Learned', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input('סֵפֶר', 'book of', { root: 'ספר' }));
    await renderAt('/roots/ספר');
    await screen.findByRole('list', { name: 'Your words' });
    expect(within(seedItem('סֵפֶר')).queryByText('Learned')).toBeNull();
    await addWord(me.id, input('סֵפֶר', 'my own note', { root: 'ספר' }));
    cleanup();
    await renderAt('/roots/ספר');
    await waitFor(() => expect(within(seedItem('סֵפֶר')).getByText('Learned')).toBeInTheDocument());
  });

  it('leaves no Add button to tap twice while the list is read again', async () => {
    const user = await renderAt('/roots/כתב');
    await screen.findByText('None of your words has this root yet.');
    const spy = vi.spyOn(dbModule, 'listWords').mockImplementation(() => new Promise(() => undefined));
    await user.click(within(seedItem(MIKHTAV)).getByRole('button', { name: 'Add to my words' }));
    expect(await within(seedItem(MIKHTAV)).findByText('Learned')).toBeInTheDocument();
    expect(within(seedItem(MIKHTAV)).queryByRole('button', { name: 'Add to my words' })).toBeNull();
    spy.mockRestore();
  });

  it('only the word being added reads Adding…', async () => {
    const user = await renderAt('/roots/כתב');
    await screen.findByText('None of your words has this root yet.');
    let release: () => void = () => undefined;
    const spy = vi.spyOn(dbModule, 'addWord').mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ id: 'saved', hebrew: MIKHTAV, english: 'letter' } as never);
        }),
    );
    await user.click(within(seedItem(MIKHTAV)).getByRole('button', { name: 'Add to my words' }));
    expect(within(seedItem(MIKHTAV)).getByRole('button', { name: 'Adding…' })).toBeDisabled();
    expect(within(seedItem(KATAV)).getByRole('button', { name: 'Add to my words' })).toBeDisabled();
    expect(screen.getAllByText('Adding…')).toHaveLength(1);
    release();
    spy.mockRestore();
  });

  it('a failed add shows an alert and re-enables the button', async () => {
    const user = await renderAt('/roots/כתב');
    await screen.findByText('None of your words has this root yet.');
    const spy = vi.spyOn(dbModule, 'addWord').mockRejectedValue(new Error('boom'));
    await user.click(within(seedItem(MIKHTAV)).getByRole('button', { name: 'Add to my words' }));
    expect(await within(seedItem(MIKHTAV)).findByRole('alert')).toHaveTextContent(
      'Could not add this word. Try again.',
    );
    expect(within(seedItem(KATAV)).queryByRole('alert')).toBeNull();
    expect(within(seedItem(MIKHTAV)).getByRole('button', { name: 'Add to my words' })).toBeEnabled();
    spy.mockRestore();
  });

  it('a valid root outside the seed list shows the learner words and no family', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input('זְמַן', 'time', { root: 'זמן' }));
    await renderAt('/roots/זמן');

    expect(screen.getByRole('heading', { level: 2, name: 'ז־מ־נ' })).toBeInTheDocument();
    expect(screen.getByText('This root is not in the built-in root list.')).toBeInTheDocument();
    const mine = await screen.findByRole('list', { name: 'Your words' });
    expect(within(mine).getByText('time')).toBeInTheDocument();
  });

  it('an invalid root shows "That is not a Hebrew root"', async () => {
    await renderAt('/roots/abc');
    expect(screen.getByRole('alert')).toHaveTextContent('That is not a Hebrew root');
    expect(screen.queryByRole('link', { name: 'Look up on Pealim' })).toBeNull();
  });
});
