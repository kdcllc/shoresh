import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../App';
import { addLearner, addWord, db, ensureDefaultLearner, listWords } from '../../data/db';
import type { Word } from '../../domain/types';
import { whenIdle } from '../../state/busy';
import { htmlTableToTsv } from './clipboard';

// Lets a test hold planImport / saveImport open to see the working labels.
const gate = vi.hoisted(() => ({ plan: null as Promise<void> | null, save: null as Promise<void> | null }));

vi.mock('../../data/importWords', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/importWords')>();
  return {
    ...actual,
    planImport: async (...args: Parameters<typeof actual.planImport>) => {
      await gate.plan;
      return actual.planImport(...args);
    },
    saveImport: async (...args: Parameters<typeof actual.saveImport>) => {
      await gate.save;
      return actual.saveImport(...args);
    },
  };
});

vi.mock('../../data/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/apiClient')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      lookUpPealim: (word: string) =>
        Promise.resolve({
          word,
          matches: [{ hebrew: 'כֶּלֶב', transliteration: 'kelev', root: '', partOfSpeech: 'Noun – masculine', meaning: word }],
          others: [],
        }),
    },
  };
});

// Short hand-written fixtures with full niqqud (no dictionary content).
const KELEV = 'כֶּלֶב'; // dog (not in the seed list: no root)
const SEFER = 'סֵפֶר'; // book (in the seed list: root ס־פ־ר)
const HATUL = 'חָתוּל'; // cat
const MELEKH = 'מֶלֶךְ'; // king

beforeEach(async () => {
  gate.plan = null;
  gate.save = null;
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function renderApp(path = '/words/import') {
  const user = userEvent.setup();
  render(<App router="memory" initialPath={path} />);
  await within(screen.getByRole('banner')).findByText(/^[^…]+$/, { selector: 'bdi' });
  if (path === '/words/import') await openPasteTab(user);
  return user;
}

/** Import words opens on "Look up words"; these tests are about the paste and file flow. */
async function openPasteTab(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('tab', { name: 'Paste or file' }));
}

function textarea(): HTMLTextAreaElement {
  return screen.getByLabelText('Paste words', { selector: 'textarea' });
}

async function pasteText(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.click(textarea());
  await user.paste(text);
}

/** Cells of the preview table's body rows, as text. */
function previewRows(): HTMLTableRowElement[] {
  const table = screen.getByRole('table');
  return Array.from(table.querySelectorAll('tbody tr'));
}

function rowFor(english: string): HTMLTableRowElement {
  const row = previewRows().find((tr) => tr.cells[2]?.textContent === english);
  if (!row) throw new Error(`No preview row for ${english}`);
  return row;
}

/** A file whose text() is stubbed (jsdom file reading is not relied on). */
function textFile(text: string, name: string, size?: number): File {
  const file = new File([text], name, { type: 'text/plain' });
  Object.defineProperty(file, 'text', { value: vi.fn(() => Promise.resolve(text)) });
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
  return file;
}

const LINES = [`${KELEV} - dog`, `${SEFER} - book`, `${MELEKH} - king`, `${HATUL}`].join('\n');

describe('ImportPage', () => {
  it('opens from the "Import words" link on the Words page and shows the form', async () => {
    const user = await renderApp('/');
    const link = await screen.findByRole('link', { name: 'Import words' });
    expect(link).toHaveAttribute('href', '/words/import');
    expect(screen.getByRole('link', { name: 'Add word' })).toHaveAttribute('href', '/words/new');

    await user.click(link);
    expect(screen.getByRole('heading', { level: 1, name: 'Import words' })).toBeInTheDocument();
    await openPasteTab(user);
    expect(textarea()).toHaveAttribute('dir', 'auto');
    expect(screen.getByLabelText('Or choose a file')).toHaveAttribute('accept', '.csv,.tsv,.txt');
    const source = screen.getByRole('combobox', { name: 'Source' });
    expect(within(source).getAllByRole('option').map((o) => o.textContent)).toEqual(['Pealim', 'Duolingo', 'Other']);
    expect(screen.queryByLabelText('Source name')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to words' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('heading', { level: 2, name: 'Add your list' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Check the words' })).not.toBeInTheDocument();
    const help = document.querySelector('.import-help');
    const details = help?.closest('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    expect(details?.querySelector('summary')).toHaveTextContent('What can I paste?');
    expect(help?.textContent).toMatch(/Pealim dictionary table/);
    expect(help?.textContent).toMatch(/Pealim search results/);
    expect(help?.textContent).toMatch(/Duolingo/);
    expect(help?.textContent).toMatch(/CSV/);
  });

  it('previews pasted lines with the format, counts, statuses and Hebrew cells', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    const user = await renderApp();
    await pasteText(user, LINES);
    expect(textarea()).toHaveValue(LINES);
    await user.click(screen.getByRole('button', { name: 'Preview' }));

    expect(await screen.findByText('Format: Word list')).toBeInTheDocument();
    expect(screen.getByText('2 new · 1 already have · 1 with problems')).toBeInTheDocument();
    expect(screen.queryByText(/Showing the first/)).not.toBeInTheDocument();
    const headers = within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['Include', 'Hebrew', 'English', 'Root', 'Part of speech', 'Status']);
    expect(previewRows()).toHaveLength(4);

    const dog = rowFor('dog');
    expect(dog.cells[1]).toHaveTextContent(KELEV);
    const dogHebrew = dog.cells[1]?.querySelector('span');
    expect(dogHebrew).toHaveAttribute('lang', 'he');
    expect(dogHebrew).toHaveAttribute('dir', 'rtl');
    expect(dog.cells[3]?.textContent).toBe('');
    expect(dog.cells[5]).toHaveTextContent('New');
    expect(screen.getByRole('checkbox', { name: 'Include dog' })).toBeChecked();

    // The seed list fills the root of סֵפֶר, shown with maqaf through HebrewText.
    const book = rowFor('book');
    expect(book.cells[3]?.textContent).toBe('ס־פ־ר');
    expect(book.cells[3]?.querySelector('span')).toHaveAttribute('lang', 'he');
    expect(book.cells[4]).toHaveTextContent('Noun');

    const king = rowFor('king');
    expect(king.cells[5]).toHaveTextContent('Already have');
    expect(within(king).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 2 words' })).toBeEnabled();
  });

  it('shows a problem row with its problem text and no checkbox', async () => {
    const user = await renderApp();
    await pasteText(user, LINES);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByText('Format: Word list');

    const problem = previewRows().find((tr) => tr.cells[1]?.textContent === HATUL);
    expect(problem).toBeDefined();
    expect(problem?.cells[5]).toHaveTextContent('No English');
    expect(within(problem as HTMLElement).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  });

  it('leaves an unchecked row out and disables Import at 0', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog\n${HATUL} - cat`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByText('2 new · 0 already have · 0 with problems');

    await user.click(screen.getByRole('checkbox', { name: 'Include cat' }));
    expect(screen.getByRole('checkbox', { name: 'Include cat' })).not.toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'Include dog' }));
    expect(screen.getByRole('button', { name: 'Import 0 words' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Include dog' }));

    await user.click(screen.getByRole('button', { name: 'Import 1 word' }));
    expect(await screen.findByText(/^Added 1 word\./)).toBeInTheDocument();
    const me = await ensureDefaultLearner();
    const words = await listWords(me.id);
    expect(words.map((w) => w.hebrew)).toEqual([KELEV]);
  });

  it('imports the checked words with the chosen source, shows the success message and refreshes Words', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog\n${HATUL} - cat`);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Source' }), 'Duolingo');
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await user.click(await screen.findByRole('button', { name: 'Import 2 words' }));

    const status = await screen.findByText(/^Added 2 words\./);
    expect(within(status).getByRole('link', { name: 'Start review' })).toHaveAttribute('href', '/review');
    expect(within(status).getByRole('link', { name: 'Start review' })).toHaveFocus();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Import \d/ })).not.toBeInTheDocument();
    const me = await ensureDefaultLearner();
    const words = await listWords(me.id);
    expect(words.map((w) => w.hebrew).sort()).toEqual([KELEV, HATUL].sort());
    expect(words.every((w) => w.source === 'Duolingo')).toBe(true);
    expect(await db.reviews.count()).toBe(4);

    await user.click(within(status).getByRole('link', { name: 'Go to words' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Words' })).toBeInTheDocument();
    expect(await screen.findByText('2 words')).toBeInTheDocument();
  });

  it('stores the Source name typed for Other', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Source' }), 'Other');
    await user.type(screen.getByLabelText('Source name'), 'Ulpan class');
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await user.click(await screen.findByRole('button', { name: 'Import 1 word' }));
    await screen.findByText(/^Added 1 word\./);

    const me = await ensureDefaultLearner();
    const [word] = await listWords(me.id);
    expect(word?.source).toBe('Ulpan class');
  });

  it('pastes an HTML table through htmlTableToTsv and previews it as a Pealim dictionary table', async () => {
    const user = await renderApp();
    const html =
      '<meta charset="utf-8"><table><thead><tr><th>Word</th><th>Root</th><th>Part of speech</th><th>Meaning</th></tr></thead>' +
      `<tbody><tr><td>${KELEV}\n  kelev</td><td>כ - ל - ב</td><td>Noun – masculine</td><td>dog</td></tr></tbody></table>`;
    const tsv = htmlTableToTsv(html);
    // Precondition: the clipboard HTML really holds a table, and its text differs from the plain text.
    expect(tsv).toBe(`Word\tRoot\tPart of speech\tMeaning\n${KELEV} kelev\tכ - ל - ב\tNoun – masculine\tdog`);

    const notPrevented = fireEvent.paste(textarea(), {
      clipboardData: { getData: (type: string) => (type === 'text/html' ? html : 'plain text only') },
    });
    expect(notPrevented).toBe(false);
    expect(textarea()).toHaveValue(tsv);

    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('Format: Pealim dictionary table')).toBeInTheDocument();
    const dog = rowFor('dog');
    expect(dog.cells[1]).toHaveTextContent(KELEV);
    expect(dog.cells[3]?.textContent).toBe('כ־ל־ב');
    expect(dog.cells[4]).toHaveTextContent('Noun');
  });

  it('lets the default paste happen when the clipboard HTML has no table', async () => {
    await renderApp();
    const notPrevented = fireEvent.paste(textarea(), {
      clipboardData: { getData: (type: string) => (type === 'text/html' ? '<p>hello</p>' : 'hello') },
    });
    expect(notPrevented).toBe(true);
    expect(textarea()).toHaveValue('');
  });

  it('fills the textarea with the text of a chosen file', async () => {
    const user = await renderApp();
    const content = `Hebrew,English\n${KELEV},dog\n${HATUL},cat`;
    const file = textFile(content, 'words.csv');
    await user.upload(screen.getByLabelText('Or choose a file'), file);
    await waitFor(() => expect(textarea()).toHaveValue(content));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('Format: CSV file')).toBeInTheDocument();
    expect(screen.getByText('2 new · 0 already have · 0 with problems')).toBeInTheDocument();
  });

  it('refuses a file over 1 MB without reading it, and reads one of exactly 1 MB', async () => {
    const user = await renderApp();
    const big = textFile(`${KELEV} - dog`, 'big.txt', 1_048_577);
    await user.upload(screen.getByLabelText('Or choose a file'), big);
    expect(await screen.findByRole('alert')).toHaveTextContent('That file is over 1 MB.');
    expect(big.text).not.toHaveBeenCalled();
    expect(textarea()).toHaveValue('');

    const limit = textFile(`${HATUL} - cat`, 'limit.txt', 1_048_576);
    await user.upload(screen.getByLabelText('Or choose a file'), limit);
    await waitFor(() => expect(textarea()).toHaveValue(`${HATUL} - cat`));
    expect(limit.text).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides the preview and the Import button when the text is edited after Preview', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByRole('button', { name: 'Import 1 word' })).toBeEnabled();

    await user.type(textarea(), `\n${HATUL} - cat`);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Import \d/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Format:/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByRole('button', { name: 'Import 2 words' })).toBeEnabled();
  });

  it('reads the same file again when it is chosen twice, and hides the earlier preview', async () => {
    const user = await renderApp();
    const content = `${KELEV} - dog`;
    const file = textFile(content, 'words.txt');
    const input = screen.getByLabelText('Or choose a file');
    await user.upload(input, file);
    await waitFor(() => expect(textarea()).toHaveValue(content));
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByRole('table');

    await user.upload(input, file);
    await waitFor(() => expect(file.text).toHaveBeenCalledTimes(2));
    expect(textarea()).toHaveValue(content);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Import \d/ })).not.toBeInTheDocument();
  });

  it('shows "Showing the first 2,000 rows." for a 2,001-line paste', async () => {
    const user = await renderApp();
    const lines = Array.from({ length: 2001 }, (_, i) => `${KELEV} - dog ${i + 1}`).join('\n');
    await pasteText(user, lines);
    await user.click(screen.getByRole('button', { name: 'Preview' }));

    expect(await screen.findByText('Showing the first 2,000 rows.')).toBeInTheDocument();
    expect(screen.getByText('1 new · 1999 already have · 0 with problems')).toBeInTheDocument();
    expect(previewRows()).toHaveLength(2000);
  }, 30_000);

  it('shows an alert and adds no words when saving fails', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog\n${SEFER} - book\n${HATUL} - cat`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByText('3 new · 0 already have · 0 with problems');

    // Fail the third word's insert after the first two words were written in the transaction.
    const failOnHatul = (_key: unknown, word: Word) => {
      if (word.hebrew === HATUL) throw new Error('forced failure');
    };
    db.words.hook('creating', failOnHatul);
    try {
      await user.click(screen.getByRole('button', { name: 'Import 3 words' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/forced failure/);
    } finally {
      db.words.hook('creating').unsubscribe(failOnHatul);
    }

    expect(screen.queryByText(/^Added/)).not.toBeInTheDocument();
    expect(await db.words.count()).toBe(0);
    expect(await db.reviews.count()).toBe(0);
    // The preview stays, so the learner can try again.
    expect(screen.getByRole('button', { name: 'Import 3 words' })).toBeEnabled();
  });
});

describe('ImportPage steps', () => {
  it('makes Preview primary until a preview shows, and asks for words when the text is empty', async () => {
    const user = await renderApp();
    const preview = screen.getByRole('button', { name: 'Preview' });
    expect(preview).toHaveClass('primary');

    await user.click(preview);
    const message = screen.getByText('Paste some words or choose a file first.');
    expect(message).toHaveAttribute('id', 'import-text-error');
    expect(textarea()).toHaveFocus();
    expect(textarea()).toHaveAccessibleDescription('Paste some words or choose a file first.');
    expect(textarea().closest('.field')).toContainElement(message);
    expect(screen.queryByRole('heading', { name: 'Check the words' })).not.toBeInTheDocument();

    await user.type(textarea(), 'x');
    expect(screen.queryByText('Paste some words or choose a file first.')).not.toBeInTheDocument();
    await user.clear(textarea());
    await user.click(preview);
    await user.type(textarea(), `${KELEV} - dog`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByRole('heading', { level: 2, name: 'Check the words' });
    expect(screen.getByRole('button', { name: 'Preview' })).not.toHaveClass('primary');
  });

  it('shows step 2 with the preview and moves focus to it', async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const heading = await screen.findByRole('heading', { level: 2, name: 'Check the words' });
    expect(heading).toHaveFocus();
    // The heading goes to the top, so the sticky Import button never covers the counts.
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
    expect(scrollIntoView.mock.contexts[0]).toBe(heading);
    expect(screen.getByText('Format: Word list')).toBeInTheDocument();
    expect(within(previewRows()[0] as HTMLElement).getByText('New')).toBeInTheDocument();
  });

  it('keeps one table with explicit roles and labelled cells for the narrow card layout', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    const user = await renderApp();
    await pasteText(user, LINES);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByText('Format: Word list');

    const table = screen.getByRole('table');
    expect(document.querySelectorAll('table')).toHaveLength(1);
    expect(table).toHaveAttribute('role', 'table');
    expect(table.querySelectorAll('tbody')[0]).toHaveAttribute('role', 'rowgroup');
    const dog = rowFor('dog');
    expect(dog).toHaveAttribute('role', 'row');
    expect(Array.from(dog.cells).map((c) => c.getAttribute('data-label'))).toEqual([
      'Include',
      'Hebrew',
      'English',
      'Root',
      'Part of speech',
      'Status',
    ]);
    expect(Array.from(dog.cells).every((c) => c.getAttribute('role') === 'cell')).toBe(true);
    // The three status kinds are text, not colour alone.
    expect(rowFor('king').cells[5]).toHaveTextContent('Already have');
    expect(dog.cells[5]).toHaveTextContent('New');
    expect(rowFor('king')).toHaveClass('import-duplicate');
    expect(dog).toHaveClass('import-new');
  });

  it('Include none and Include all act on the new rows only', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, { hebrew: MELEKH, english: 'king', partOfSpeech: 'noun', tags: [] });
    const user = await renderApp();
    await pasteText(user, LINES);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByText('Format: Word list');
    expect(screen.getByRole('button', { name: 'Import 2 words' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Include none' }));
    expect(screen.getByRole('checkbox', { name: 'Include dog' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Include book' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Import 0 words' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Include all' }));
    expect(screen.getByRole('checkbox', { name: 'Include dog' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Include book' })).toBeChecked();
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Import 2 words' })).toBeEnabled();
  });

  it('keeps the Import button in a sticky container at the end of the preview', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const button = await screen.findByRole('button', { name: 'Import 1 word' });
    const box = button.closest('.import-submit');
    expect(box).not.toBeNull();
    expect(box?.previousElementSibling).toBe(screen.getByRole('table'));
  });

  it('reads "Reading…" while previewing and "Importing…" while importing', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);

    let releasePlan: () => void = () => undefined;
    gate.plan = new Promise<void>((resolve) => {
      releasePlan = resolve;
    });
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const reading = screen.getByRole('button', { name: 'Reading…' });
    expect(reading).toBeDisabled();
    releasePlan();
    const importButton = await screen.findByRole('button', { name: 'Import 1 word' });
    expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled();

    let releaseSave: () => void = () => undefined;
    gate.save = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    await user.click(importButton);
    expect(screen.getByRole('button', { name: 'Importing…' })).toBeDisabled();
    releaseSave();
    await screen.findByText(/^Added 1 word\./);
    expect(screen.queryByRole('button', { name: 'Importing…' })).not.toBeInTheDocument();
  });

  it('keeps the success message and offers Start review after importing', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await user.click(await screen.findByRole('button', { name: 'Import 1 word' }));
    const status = await screen.findByText(/^Added 1 word\./);
    expect(within(status).getByRole('link', { name: 'Go to words' })).toHaveAttribute('href', '/');
    const review = within(status).getByRole('link', { name: 'Start review' });
    expect(review).toHaveAttribute('href', '/review');
    expect(review).toHaveFocus();
  });
});

describe('ImportPage after the preview', () => {
  it('clears the paste box after a successful import', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await user.click(await screen.findByRole('button', { name: 'Import 1 word' }));
    await screen.findByText(/^Added 1 word\./);
    expect(textarea()).toHaveValue('');
    expect(await db.words.count()).toBe(1);
  });

  it('shows a save failure beside the Import button and keeps focus there', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const button = await screen.findByRole('button', { name: 'Import 1 word' });
    const fail = () => {
      // A browser drops focus from a button that becomes disabled; jsdom does not.
      button.blur();
      throw new Error('forced failure');
    };
    db.words.hook('creating', fail);
    try {
      await user.click(button);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/forced failure/);
      expect(alert.closest('.import-submit')).toBe(button.closest('.import-submit'));
    } finally {
      db.words.hook('creating').unsubscribe(fail);
    }
    expect(screen.getByRole('button', { name: 'Import 1 word' })).toHaveFocus();
    // The preview and the paste box stay, so the learner can try again.
    expect(textarea()).toHaveValue(`${KELEV} - dog`);
  });

  it('toggles the checkbox when the Include cell label is clicked', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByText('Format: Word list');
    const box = screen.getByRole('checkbox', { name: 'Include dog' });
    expect(box).toBeChecked();
    const label = box.closest('label');
    expect(label).not.toBeNull();
    expect(rowFor('dog').cells[0]).toContainElement(label);
    await user.click(label as HTMLElement);
    expect(box).not.toBeChecked();
    await user.click(label as HTMLElement);
    expect(box).toBeChecked();
  });
});

describe('ImportPage learner switch', () => {
  it('drops "Added N words" and an import error of the previous learner, and keeps the pasted text', async () => {
    const me = await ensureDefaultLearner();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByText('Format: Word list');
    await user.click(screen.getByRole('button', { name: 'Import 1 word' }));
    await screen.findByText(/^Added 1 word\./);

    await pasteText(user, `${HATUL} - cat`);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), dana.id);
    await waitFor(() => expect(screen.queryByText(/^Added/)).not.toBeInTheDocument());
    expect(textarea()).toHaveValue(`${HATUL} - cat`);

    // An error of the second learner goes the same way.
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByText('Format: Word list');
    const fail = () => {
      throw new Error('forced failure');
    };
    db.words.hook('creating', fail);
    try {
      await user.click(screen.getByRole('button', { name: 'Import 1 word' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/forced failure/);
    } finally {
      db.words.hook('creating').unsubscribe(fail);
    }
    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), me.id);
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(textarea()).toHaveValue(`${HATUL} - cat`);
  });

  it('says nothing to the next learner about an import that finishes after the switch', async () => {
    const me = await ensureDefaultLearner();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByText('Format: Word list');
    let finish = () => {};
    gate.save = new Promise((resolve) => {
      finish = resolve;
    });
    await user.click(screen.getByRole('button', { name: 'Import 1 word' }));
    const learners = screen.getByRole('combobox', { name: 'Switch learner' });
    await user.selectOptions(learners, dana.id);
    finish();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled());
    expect(screen.queryByText(/^Added/)).not.toBeInTheDocument();
    expect(textarea()).toHaveValue(`${KELEV} - dog`);
    expect(await listWords(me.id)).toHaveLength(1);
    expect(await listWords(dana.id)).toHaveLength(0);

    // Back at the first learner the saved rows are not offered again as new.
    await user.selectOptions(learners, me.id);
    await waitFor(() => expect(learners).toHaveValue(me.id));
    expect(screen.queryByRole('button', { name: 'Import 1 word' })).not.toBeInTheDocument();
  });

  it('drops the empty-box message of the previous learner', async () => {
    await ensureDefaultLearner();
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    const user = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Paste some words or choose a file first.');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), dana.id);
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});

describe('focus while the paste flow works', () => {
  const sourceName = () => screen.getByRole('combobox', { name: 'Source' });

  it('leaves focus where the learner went while the preview was read', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    let finish = () => {};
    gate.plan = new Promise((resolve) => {
      finish = resolve;
    });
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('button', { name: 'Reading…' })).toBeDisabled();
    sourceName().focus();
    finish();
    await screen.findByText('Format: Word list');
    expect(sourceName()).toHaveFocus();
  });

  it.each([
    ['succeeds', false],
    ['fails', true],
  ] as const)('leaves focus where the learner went while an import that %s ran', async (_name, fails) => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByText('Format: Word list');
    let end = () => {};
    gate.save = new Promise((resolve, reject) => {
      end = () => (fails ? reject(new Error('forced failure')) : resolve());
    });
    await user.click(screen.getByRole('button', { name: 'Import 1 word' }));
    expect(screen.getByRole('button', { name: 'Importing…' })).toBeDisabled();
    sourceName().focus();
    end();
    if (fails) expect(await screen.findByRole('alert')).toHaveTextContent(/forced failure/);
    else expect(await screen.findByText(/^Added 1 word\./)).toBeInTheDocument();
    expect(sourceName()).toHaveFocus();
  });
});

/**
 * A click as in Safari: a button, checkbox or link gets no focus. Focus goes to the nearest element
 * around it with a tabindex (often <main>), or to a text box or select that was clicked.
 */
function safariClick(el: HTMLElement) {
  const target = el.closest<HTMLElement>('[tabindex], textarea, select, input:not([type="checkbox"])');
  if (target) target.focus();
  else (document.activeElement as HTMLElement | null)?.blur();
  fireEvent.click(el);
}

describe('focus when Preview or Import ends', () => {
  const main = () => screen.getByRole('main');

  /** Two rows, so Import stays enabled when one is unticked. Holds the save that Import will start. */
  async function previewTwo() {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog\n${HATUL} - cat`);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const importButton = await screen.findByRole('button', { name: 'Import 2 words' });
    let finish = () => {};
    let fail = () => {};
    const save = new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = () => reject(new Error('forced failure'));
    });
    save.catch(() => undefined); // awaited only once Import is pressed
    gate.save = save;
    return {
      user,
      importButton,
      async end(fails = false) {
        expect(screen.getByRole('button', { name: 'Importing…' })).toBeDisabled();
        if (fails) {
          fail();
          expect(await screen.findByRole('alert')).toHaveTextContent(/forced failure/);
        } else {
          finish();
          await screen.findByText(/^Added 2 words\./);
        }
      },
    };
  }

  it('Safari: Preview goes to "Check the words"', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    let finish = () => {};
    gate.plan = new Promise<void>((resolve) => {
      finish = resolve;
    });
    safariClick(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('button', { name: 'Reading…' })).toBeDisabled();
    expect(main()).toHaveFocus();
    finish();
    expect(await screen.findByRole('heading', { level: 2, name: 'Check the words' })).toHaveFocus();
  });

  it('Safari: Import goes to Start review', async () => {
    const { importButton, end } = await previewTwo();
    safariClick(importButton);
    expect(main()).toHaveFocus();
    await end();
    expect(screen.getByRole('link', { name: 'Start review' })).toHaveFocus();
  });

  it('Safari: an import that fails goes to the Import button', async () => {
    const { importButton, end } = await previewTwo();
    safariClick(importButton);
    expect(main()).toHaveFocus();
    await end(true);
    expect(screen.getByRole('button', { name: 'Import 2 words' })).toHaveFocus();
  });

  it.each([
    ['succeeds', false],
    ['fails', true],
  ] as const)('Safari: stays where it is when the learner unticks a row and the import %s', async (_name, fails) => {
    const { importButton, end } = await previewTwo();
    safariClick(importButton);
    safariClick(screen.getByRole('checkbox', { name: 'Include cat' }));
    expect(screen.getByRole('checkbox', { name: 'Include cat' })).not.toBeChecked();
    await end(fails);
    // Import could take focus here: a row is still ticked.
    if (fails) expect(screen.getByRole('button', { name: 'Import 1 word' })).toBeEnabled();
    expect(main()).toHaveFocus();
  });

  it('goes to Start review when the row box the learner used is gone with the preview', async () => {
    const { user, importButton, end } = await previewTwo();
    await user.click(importButton);
    const cat = screen.getByRole('checkbox', { name: 'Include cat' });
    await user.click(cat);
    expect(cat).toHaveFocus();
    await end();
    expect(cat).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start review' })).toHaveFocus();
  });
});

describe('htmlTableToTsv', () => {
  it('returns null when the HTML has no table', () => {
    expect(htmlTableToTsv('<p>dog</p><ul><li>cat</li></ul>')).toBeNull();
    expect(htmlTableToTsv('')).toBeNull();
  });

  it('keeps a <th> header row and collapses whitespace runs inside a cell to one space', () => {
    const html =
      '<table><tr><th> Word </th><th>Meaning</th></tr>' +
      `<tr><td>${SEFER}\n\t  sefer</td><td>  a\n\nbook \t (to read)  </td></tr></table>`;
    // Precondition: the cell really holds newlines and tabs.
    expect(html).toContain('\n\t');
    expect(htmlTableToTsv(html)).toBe(`Word\tMeaning\n${SEFER} sefer\ta book (to read)`);
  });
});

async function settleBusy() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('an update waits for the import screen', () => {
  it('holds back whenIdle while pasted text, an open preview and a running save last, and releases it after', async () => {
    const user = await renderApp();
    const early = vi.fn();
    whenIdle(early);
    await settleBusy();
    expect(early).toHaveBeenCalledTimes(1); // nothing typed: no hold

    await pasteText(user, `${KELEV} - dog`);
    const typed = vi.fn();
    whenIdle(typed);
    await settleBusy();
    expect(typed).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const importButton = await screen.findByRole('button', { name: 'Import 1 word' });
    await settleBusy();
    expect(typed).not.toHaveBeenCalled(); // an open preview

    let releaseSave: () => void = () => undefined;
    gate.save = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    await user.click(importButton);
    await settleBusy();
    expect(typed).not.toHaveBeenCalled(); // a running save
    await act(async () => {
      releaseSave();
      await Promise.resolve();
    });
    await screen.findByText(/^Added 1 word\./);
    await waitFor(() => expect(typed).toHaveBeenCalledTimes(1));
  });

  it('releases it when the pasted text is cleared', async () => {
    const user = await renderApp();
    await pasteText(user, `${KELEV} - dog`);
    const idle = vi.fn();
    whenIdle(idle);
    await settleBusy();
    expect(idle).not.toHaveBeenCalled();
    await user.clear(textarea());
    await settleBusy();
    expect(idle).toHaveBeenCalledTimes(1);
  });

  it('holds it back while words are typed in the lookup box and while they are added, and releases it after', async () => {
    const user = await renderApp();
    await user.click(screen.getByRole('tab', { name: 'Look up words' }));
    const box = screen.getByRole('textbox', { name: 'Words to look up' });
    const idle = vi.fn();
    whenIdle(idle);
    await settleBusy();
    expect(idle).toHaveBeenCalledTimes(1);

    await user.type(box, 'dog');
    const typed = vi.fn();
    whenIdle(typed);
    await settleBusy();
    expect(typed).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Look up' }));
    const add = await screen.findByRole('button', { name: 'Add 1 word' });
    let releaseSave: () => void = () => undefined;
    gate.save = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    await user.click(add);
    expect(screen.getByRole('button', { name: 'Adding…' })).toBeDisabled();
    fireEvent.change(box, { target: { value: '' } });
    await settleBusy();
    expect(typed).not.toHaveBeenCalled(); // the save is still running
    await act(async () => {
      releaseSave();
      await Promise.resolve();
    });
    await waitFor(() => expect(typed).toHaveBeenCalledTimes(1));
  });

  it('releases it when the lookup box is cleared', async () => {
    const user = await renderApp();
    await user.click(screen.getByRole('tab', { name: 'Look up words' }));
    const box = screen.getByRole('textbox', { name: 'Words to look up' });
    await user.type(box, 'dog');
    const idle = vi.fn();
    whenIdle(idle);
    await settleBusy();
    expect(idle).not.toHaveBeenCalled();
    await user.clear(box);
    await settleBusy();
    expect(idle).toHaveBeenCalledTimes(1);
  });
});
