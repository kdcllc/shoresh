import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { addLearner, addWord, db, ensureDefaultLearner, listWords } from '../../data/db';
import type { WordInput } from '../../domain/types';

// Original test words with full niqqud.
const SEFER = 'סֵפֶר'; // book
const KATAV = 'כָּתַב'; // he wrote
const MELEKH = 'מֶלֶךְ'; // king
const EMPTY = 'No words yet. Add the words you learned today.';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function input(hebrew: string, english: string, overrides: Partial<WordInput> = {}): WordInput {
  return { hebrew, english, partOfSpeech: 'noun', tags: [], ...overrides };
}

async function renderApp(path = '/') {
  const user = userEvent.setup();
  render(<App router="memory" initialPath={path} />);
  await within(screen.getByRole('banner')).findByText(/^[^…]+$/, { selector: 'bdi' });
  return user;
}

/** The text of every Hebrew element inside the word list. */
function listedHebrew(): string[] {
  const list = document.querySelector('.word-list');
  if (!list) return [];
  return Array.from(list.querySelectorAll('.word-hebrew')).map((el) => el.textContent ?? '');
}

describe('WordsPage', () => {
  it('shows the empty state and an Add word link', async () => {
    await renderApp();
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add word' })).toHaveAttribute('href', '/words/new');
  });

  it('lists words with Hebrew, transliteration, English, count and a root link', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(KATAV, 'to write', { partOfSpeech: 'verb', root: 'כתב', transliteration: 'katav' }));
    await addWord(me.id, input(SEFER, 'book'));
    await renderApp();

    expect(await screen.findByText('2 words')).toBeInTheDocument();
    expect(listedHebrew().sort()).toEqual([KATAV, SEFER].sort());
    const hebrew = document.querySelector('.word-list [lang="he"]');
    expect(hebrew).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText('katav')).toBeInTheDocument();
    expect(screen.getByText('to write')).toBeInTheDocument();
    const rootLink = screen.getByRole('link', { name: /^Root(?!s)/ });
    expect(decodeURI(rootLink.getAttribute('href') ?? '')).toBe('/roots/כתב');
    expect(within(rootLink).getByText('כ־ת־ב')).toHaveAttribute('lang', 'he');
  });

  it('adds a word with niqqud and lists it with niqqud', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    await user.type(screen.getByLabelText('Tags', { selector: 'input' }), 'home, Duolingo ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('1 word')).toBeInTheDocument();
    expect(listedHebrew()).toEqual([SEFER]);
    const me = await ensureDefaultLearner();
    const [saved] = await listWords(me.id);
    expect(saved?.hebrew).toBe(SEFER);
    expect(saved?.tags).toEqual(['home', 'Duolingo']);
  });

  it('search without niqqud finds a word typed with niqqud', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(SEFER, 'book'));
    await addWord(me.id, input(MELEKH, 'king'));
    const user = await renderApp();
    await screen.findByText('2 words');

    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'ספר');
    await waitFor(() => expect(listedHebrew()).toEqual([SEFER]));
    expect(screen.getByText('1 of 2 words')).toBeInTheDocument();

    // Final-letter forms are ignored too: מלכ finds מֶלֶךְ.
    await user.clear(screen.getByRole('searchbox', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'מלכ');
    await waitFor(() => expect(listedHebrew()).toEqual([MELEKH]));

    await user.clear(screen.getByRole('searchbox', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'zebra');
    expect(await screen.findByText('No words match your search.')).toBeInTheDocument();
  });

  it('switching learner shows a separate empty list', async () => {
    const me = await ensureDefaultLearner();
    // A later createdAt keeps "Me" the default (first) learner.
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    await addWord(me.id, input(SEFER, 'book'));
    const user = await renderApp();
    await screen.findByText('1 word');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), dana.id);
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByText('Dana', { selector: 'bdi' })).toBeInTheDocument();
    expect(listedHebrew()).toEqual([]);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), me.id);
    expect(await screen.findByText('1 word')).toBeInTheDocument();
    expect(listedHebrew()).toEqual([SEFER]);
  });
});

describe('WordForm', () => {
  it('marks the Hebrew and Root fields RTL Hebrew and shows Gender only for nouns, Binyan only for verbs', async () => {
    const user = await renderApp('/words/new');
    const hebrew = screen.getByLabelText('Hebrew', { selector: 'input' });
    expect(hebrew).toHaveAttribute('dir', 'rtl');
    expect(hebrew).toHaveAttribute('lang', 'he');
    expect(hebrew).toBeRequired();
    expect(screen.getByLabelText('English', { selector: 'input' })).toBeRequired();
    expect(screen.getByLabelText('Root', { selector: 'input' })).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('combobox', { name: 'Gender' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Binyan' })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Part of speech' }), 'verb');
    expect(screen.queryByRole('combobox', { name: 'Gender' })).not.toBeInTheDocument();
    const binyan = screen.getByRole('combobox', { name: 'Binyan' });
    expect(within(binyan).getByRole('option', { name: "Pa'al (פָּעַל)" })).toBeInTheDocument();
    expect(within(binyan).getAllByRole('option')).toHaveLength(8);
  });

  it('suggests root details for the seed verb כָּתַב and fills them on "Use these details"', async () => {
    const user = await renderApp('/words/new');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Part of speech' }), 'verb');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), KATAV);

    const suggestion = await screen.findByText(/Found in the root list:/);
    expect(within(suggestion).getByText('כ־ת־ב')).toHaveAttribute('lang', 'he');
    expect(suggestion.textContent).toBe('Found in the root list: כ־ת־ב');

    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'write (my own gloss)');
    await user.click(screen.getByRole('button', { name: 'Use these details' }));

    expect(screen.getByLabelText('Root', { selector: 'input' })).toHaveValue('כ־ת־ב');
    expect(screen.getByRole('combobox', { name: 'Binyan' })).toHaveValue('paal');
    expect(screen.getByRole('combobox', { name: 'Part of speech' })).toHaveValue('verb');
    expect(screen.getByLabelText('Transliteration', { selector: 'input' })).toHaveValue('katav');
    // English was not empty, so it is kept.
    expect(screen.getByLabelText('English', { selector: 'input' })).toHaveValue('write (my own gloss)');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('1 word');
    const me = await ensureDefaultLearner();
    const [saved] = await listWords(me.id);
    expect(saved).toMatchObject({
      hebrew: KATAV,
      root: 'כתב',
      binyan: 'paal',
      pattern: 'CaCaC',
      englishPresent3s: 'writes',
      english: 'write (my own gloss)',
    });
    expect(saved?.forms?.infinitive).toBe('לִכְתּוֹב');
  });

  it('fills English from the seed word when English is empty and gender for a seed noun', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), 'מכתב');
    await user.click(await screen.findByRole('button', { name: 'Use these details' }));
    expect(screen.getByLabelText('English', { selector: 'input' })).toHaveValue('letter (that you mail)');
    expect(screen.getByRole('combobox', { name: 'Gender' })).toHaveValue('masculine');
    expect(screen.getByLabelText('Root', { selector: 'input' })).toHaveValue('כ־ת־ב');
  });

  it('shows no suggestion for a word that is not in the root list', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), 'זברה');
    expect(screen.queryByText(/Found in the root list/)).not.toBeInTheDocument();
  });

  it('shows "Root needs 3 or 4 Hebrew letters" for an invalid root and does not save', async () => {
    const user = await renderApp('/words/new');
    await user.type(screen.getByLabelText('Hebrew', { selector: 'input' }), SEFER);
    await user.type(screen.getByLabelText('English', { selector: 'input' }), 'book');
    const root = screen.getByLabelText('Root', { selector: 'input' });
    await user.type(root, 'סף');
    await user.tab();

    expect(await screen.findByText('Root needs 3 or 4 Hebrew letters')).toBeInTheDocument();
    expect(root).toHaveAttribute('aria-invalid', 'true');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Add word' })).toBeInTheDocument();
    const me = await ensureDefaultLearner();
    expect(await listWords(me.id)).toHaveLength(0);

    // A root typed with separators and a final letter parses.
    await user.clear(root);
    await user.type(root, 'ס.פ.ר');
    expect(screen.queryByText('Root needs 3 or 4 Hebrew letters')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('1 word');
    expect((await listWords(me.id))[0]?.root).toBe('ספר');
  });

  it('requires Hebrew and English', async () => {
    const user = await renderApp('/words/new');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Hebrew and English are required.')).toBeInTheDocument();
    const me = await ensureDefaultLearner();
    expect(await listWords(me.id)).toHaveLength(0);
  });
});

describe('WordDetailPage', () => {
  it('shows the word, its root link and a Pealim link that opens in a new tab', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(KATAV, 'to write', { partOfSpeech: 'verb', root: 'כתב', binyan: 'paal' }));
    await renderApp(`/words/${word.id}`);

    const title = await screen.findByRole('heading', { level: 1 });
    expect(title).toHaveTextContent(KATAV);
    expect(title).toHaveAttribute('lang', 'he');
    expect(title).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText('to write')).toBeInTheDocument();
    expect(decodeURI(screen.getByRole('link', { name: 'כ־ת־ב' }).getAttribute('href') ?? '')).toBe('/roots/כתב');
    const pealim = screen.getByRole('link', { name: 'Look up on Pealim' });
    expect(pealim).toHaveAttribute('href', 'https://www.pealim.com/search/?q=%D7%9B%D7%AA%D7%91');
    expect(pealim).toHaveAttribute('target', '_blank');
    expect(pealim).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('has no Pealim link when the word has no root', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    await renderApp(`/words/${word.id}`);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('link', { name: 'Look up on Pealim' })).not.toBeInTheDocument();
  });

  it('edits a word through the reused form', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book', { root: 'ספר' }));
    const user = await renderApp(`/words/${word.id}`);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));

    expect(screen.getByRole('heading', { level: 1, name: 'Edit word' })).toBeInTheDocument();
    expect(screen.getByLabelText('Hebrew', { selector: 'input' })).toHaveValue(SEFER);
    expect(screen.getByLabelText('Root', { selector: 'input' })).toHaveValue('ס־פ־ר');
    const english = screen.getByLabelText('English', { selector: 'input' });
    await user.clear(english);
    await user.type(english, 'a book');
    await user.clear(screen.getByLabelText('Root', { selector: 'input' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('a book')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Words' })).toBeInTheDocument();
    const saved = (await listWords(me.id))[0];
    expect(saved).toMatchObject({ id: word.id, english: 'a book', hebrew: SEFER });
    expect(saved?.root).toBeUndefined();
  });

  it('deletes a word only after window.confirm', async () => {
    const me = await ensureDefaultLearner();
    const word = await addWord(me.id, input(SEFER, 'book'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const user = await renderApp(`/words/${word.id}`);

    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(await db.words.get(word.id)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(await db.words.get(word.id)).toBeUndefined();
    expect(await db.reviews.where('wordId').equals(word.id).count()).toBe(0);
  });

  it('shows "Word not found" for an unknown id', async () => {
    await renderApp('/words/missing');
    expect(await screen.findByRole('heading', { level: 1, name: 'Word not found' })).toBeInTheDocument();
  });
});
