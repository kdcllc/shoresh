import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { addWord, db, ensureDefaultLearner, listWords } from '../../data/db';
import type { Word } from '../../domain/types';
import { htmlTableToTsv } from './clipboard';

// Short hand-written fixtures with full niqqud (no dictionary content).
const KELEV = 'כֶּלֶב'; // dog (not in the seed list: no root)
const SEFER = 'סֵפֶר'; // book (in the seed list: root ס־פ־ר)
const HATUL = 'חָתוּל'; // cat
const MELEKH = 'מֶלֶךְ'; // king

beforeEach(async () => {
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
  return user;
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
    expect(textarea()).toHaveAttribute('dir', 'auto');
    expect(screen.getByLabelText('Or choose a file')).toHaveAttribute('accept', '.csv,.tsv,.txt');
    const source = screen.getByRole('combobox', { name: 'Source' });
    expect(within(source).getAllByRole('option').map((o) => o.textContent)).toEqual(['Pealim', 'Duolingo', 'Other']);
    expect(screen.queryByLabelText('Source name')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeInTheDocument();
    const help = document.querySelector('.import-help');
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
    expect(dog.cells[1]).toHaveAttribute('lang', 'he');
    expect(dog.cells[1]).toHaveAttribute('dir', 'rtl');
    expect(dog.cells[3]?.textContent).toBe('');
    expect(dog.cells[5]).toHaveTextContent('New');
    expect(screen.getByRole('checkbox', { name: 'Include dog' })).toBeChecked();

    // The seed list fills the root of סֵפֶר, shown with maqaf through HebrewText.
    const book = rowFor('book');
    expect(book.cells[3]?.textContent).toBe('ס־פ־ר');
    expect(book.cells[3]).toHaveAttribute('lang', 'he');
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
