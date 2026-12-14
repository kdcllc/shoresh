import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { addWord, db, deleteWord, ensureDefaultLearner, getSetting, listLearners, listWords } from '../../data/db';
import { THEME_KEY } from '../../state/theme';
import type { ExportFile, WordInput } from '../../domain/types';

// Original test words with full niqqud.
const SEFER = 'סֵפֶר'; // book
const SHALOM = 'שָׁלוֹם'; // hello, peace

const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

beforeEach(async () => {
  window.localStorage.removeItem(THEME_KEY);
  document.documentElement.removeAttribute('data-theme');
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
});

function input(hebrew: string, english: string, overrides: Partial<WordInput> = {}): WordInput {
  return { hebrew, english, partOfSpeech: 'noun', tags: [], ...overrides };
}

function banner() {
  return within(screen.getByRole('banner'));
}

async function renderApp(path = '/settings') {
  const user = userEvent.setup();
  render(<App router="memory" initialPath={path} />);
  await banner().findByText(/^[^…]+$/, { selector: 'bdi' });
  return user;
}

function listedHebrew(): string[] {
  const list = document.querySelector('.word-list');
  return list ? Array.from(list.querySelectorAll('.word-hebrew')).map((el) => el.textContent ?? '') : [];
}

/** A JSON file whose text() is stubbed (jsdom file reading is not relied on). */
function jsonFile(text: string, name = 'shoresh.json'): File {
  const file = new File([text], name, { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(text) });
  return file;
}

/** Stubs Blob URLs and the download click; returns what was "downloaded". */
function stubDownload() {
  const blobs: Blob[] = [];
  const downloads: string[] = [];
  URL.createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob);
    return 'blob:shoresh-test';
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
  return { blobs, downloads };
}

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

describe('SettingsPage', () => {
  it('niqqud toggle hides niqqud in the word list and is remembered', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(SEFER, 'book'));
    const user = await renderApp();

    const toggle = screen.getByRole('checkbox', { name: 'Show niqqud' });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    await expect.poll(() => getSetting('showNiqqud', true)).toBe(false);

    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Words' }));
    await waitFor(() => expect(listedHebrew()).toEqual(['ספר']));
    // Stored text keeps its niqqud.
    expect((await listWords(me.id))[0]?.hebrew).toBe(SEFER);

    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Settings' }));
    await user.click(screen.getByRole('checkbox', { name: 'Show niqqud' }));
    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Words' }));
    await waitFor(() => expect(listedHebrew()).toEqual([SEFER]));
  });

  it('theme: System is the default, a change applies at once and survives a remount', async () => {
    const user = await renderApp();
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    expect(within(group).getAllByRole('radio').map((r) => r.parentElement?.textContent)).toEqual(['System', 'Light', 'Dark']);
    expect(within(group).getByRole('radio', { name: 'System' })).toBeChecked();

    await user.click(within(group).getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark');

    cleanup();
    await renderApp();
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'System' })).not.toBeChecked();

    await user.click(screen.getByRole('radio', { name: 'System' }));
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(window.localStorage.getItem(THEME_KEY)).toBeNull();
  });

  it('Hebrew card: sample word follows the niqqud setting', async () => {
    const user = await renderApp();
    const card = screen.getByRole('region', { name: 'Hebrew' });
    expect(within(card).getByText(/vowel marks/)).toBeInTheDocument();
    const sample = card.querySelector('[lang="he"]') as HTMLElement;
    expect(sample).toHaveAttribute('dir', 'rtl');
    expect(sample.textContent).toBe(SHALOM);
    await user.click(within(card).getByRole('checkbox', { name: 'Show niqqud' }));
    expect(sample.textContent).toBe('שלום');
  });

  it('shows four groups with the learner and data messages inside their own group', async () => {
    const user = await renderApp();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Appearance',
      'Hebrew',
      'Learners',
      'Your data',
    ]);
    const learners = screen.getByRole('region', { name: 'Learners' });
    const data = screen.getByRole('region', { name: 'Your data' });
    expect(
      within(data).getByText(
        'Import adds the learner, words, reviews and stories in a file to this device, or replaces the ones already here. A file holds one learner.',
      ),
    ).toBeInTheDocument();
    expect(within(data).getByRole('button', { name: 'Export my words' })).toHaveClass('primary');
    expect(within(data).getByText(/holds one learner/)).toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'New learner name' }), 'Dana');
    await user.click(screen.getByRole('button', { name: 'Add learner' }));
    expect(await within(learners).findByRole('status')).toHaveTextContent('Added learner Dana.');
    expect(within(data).queryByRole('status')).toBeNull();

    await user.upload(screen.getByLabelText('Import', { selector: 'input' }), jsonFile('nope'));
    const alert = await within(data).findByRole('alert');
    expect(alert).toHaveTextContent('Not a Shoresh export file');
    expect(alert).toHaveClass('error');
    expect(within(learners).queryByRole('alert')).toBeNull();
  });

  it('empty names show "Enter a name." under the field and focus it', async () => {
    const user = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Add learner' }));
    const add = screen.getByRole('textbox', { name: 'New learner name' });
    expect(screen.getByText('Enter a name.')).toBeInTheDocument();
    expect(add).toHaveFocus();
    expect(add).toHaveAccessibleDescription('Enter a name.');
    // Directly under the box, before the button.
    expect(add.nextElementSibling).toHaveTextContent('Enter a name.');
    await user.type(add, 'x');
    expect(screen.queryByText('Enter a name.')).toBeNull();
    expect(await listLearners()).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Rename Me' }));
    const name = screen.getByRole('textbox', { name: 'New name for Me' });
    await user.clear(name);
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(screen.getByText('Enter a name.')).toBeInTheDocument();
    expect(name).toHaveFocus();
    expect(name).toHaveAccessibleDescription('Enter a name.');
    expect(name.nextElementSibling).toHaveTextContent('Enter a name.');
    expect((await listLearners())[0]?.name).toBe('Me');
  });

  it('focus: rename opens in the name box and returns to Rename after save or Cancel', async () => {
    const user = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Rename Me' }));
    expect(screen.getByRole('textbox', { name: 'New name for Me' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Rename Me' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Rename Me' }));
    const name = screen.getByRole('textbox', { name: 'New name for Me' });
    await user.clear(name);
    await user.type(name, 'Avi{Enter}');
    expect(await screen.findByRole('button', { name: 'Rename Avi' })).toHaveFocus();
  });

  it('disables export and import while exporting or importing, then gives focus back', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(SEFER, 'book'));
    stubDownload();
    const user = await renderApp();
    const exportButton = screen.getByRole('button', { name: 'Export my words' });
    const importInput = screen.getByLabelText('Import', { selector: 'input' });
    exportButton.focus();
    fireEvent.click(exportButton);
    expect(exportButton).toBeDisabled();
    expect(importInput).toBeDisabled();
    // Browsers take focus off a disabled control; jsdom does not, so do it here.
    exportButton.blur();
    expect(document.body).toHaveFocus();
    expect(await screen.findByRole('status')).toHaveTextContent('Exported 1 words.');
    await waitFor(() => expect(exportButton).toBeEnabled());
    expect(importInput).toBeEnabled();
    expect(exportButton).toHaveFocus();

    // Reading the file waits until the test releases it.
    let release: (text: string) => void = () => {};
    const file = new File(['x'], 'shoresh.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: () => new Promise<string>((resolve) => (release = resolve)) });
    await user.upload(importInput, file);
    expect(exportButton).toBeDisabled();
    expect(importInput).toBeDisabled();
    release('nope');
    expect(await screen.findByRole('alert')).toHaveTextContent('Not a Shoresh export file');
    await waitFor(() => expect(importInput).toBeEnabled());
    expect(exportButton).toBeEnabled();
  });

  it('scrolls each new message, name error and rename form into view', async () => {
    const scrolled: string[] = [];
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element, options: unknown) {
      scrolled.push(`${this.textContent} ${JSON.stringify(options)}`);
    };
    try {
      stubDownload();
      const user = await renderApp();
      await user.click(screen.getByRole('button', { name: 'Export my words' }));
      await waitFor(() => expect(scrolled).toEqual(['Exported 0 words. {"block":"nearest"}']));
      await user.type(screen.getByRole('textbox', { name: 'New learner name' }), 'Dana{Enter}');
      await waitFor(() => expect(scrolled).toHaveLength(2));
      expect(scrolled[1]).toBe('Added learner Dana. {"block":"nearest"}');
      await user.click(screen.getByRole('button', { name: 'Add learner' }));
      await waitFor(() => expect(scrolled).toHaveLength(3));
      expect(scrolled[2]).toBe('New learner nameEnter a name.Add learner {"block":"nearest"}');
      await user.click(screen.getByRole('button', { name: 'Rename Me' }));
      expect(scrolled[3]).toBe('New name for MeSave nameCancel {"block":"nearest"}');
    } finally {
      proto.scrollIntoView = before;
    }
  });

  it('shows "Renamed to <name>." in Learners and clears it when the next learner action starts', async () => {
    const user = await renderApp();
    const learners = screen.getByRole('region', { name: 'Learners' });
    await user.click(screen.getByRole('button', { name: 'Rename Me' }));
    const name = screen.getByRole('textbox', { name: 'New name for Me' });
    await user.clear(name);
    await user.type(name, 'Avi{Enter}');
    const status = await within(learners).findByRole('status');
    expect(status).toHaveTextContent('Renamed to Avi.');
    expect(within(status).getByText('Avi', { selector: 'bdi' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Rename Avi' }));
    expect(within(learners).queryByRole('status')).toBeNull();
    await user.clear(screen.getByRole('textbox', { name: 'New name for Avi' }));
    await user.type(screen.getByRole('textbox', { name: 'New name for Avi' }), 'Ben{Enter}');
    expect(await within(learners).findByRole('status')).toHaveTextContent('Renamed to Ben.');

    await user.type(screen.getByRole('textbox', { name: 'New learner name' }), 'Dana{Enter}');
    expect(await within(learners).findByText(/Added learner/)).toBeInTheDocument();
    expect(within(learners).queryByText(/Renamed to/)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Rename Ben' }));
    expect(within(learners).queryByRole('status')).toBeNull();
  });

  it('adds a learner once when the form is submitted twice', async () => {
    const user = await renderApp();
    const box = screen.getByRole('textbox', { name: 'New learner name' });
    await user.type(box, 'Dana');
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await screen.findByText(/Added learner/);
    expect((await listLearners()).map((l) => l.name).sort()).toEqual(['Dana', 'Me']);
  });

  it('lists learners, renames one and adds another', async () => {
    const user = await renderApp();
    const list = document.querySelector('.learner-list') as HTMLElement;
    expect(within(list).getByText('Me')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Rename Me' }));
    const name = screen.getByRole('textbox', { name: 'New name for Me' });
    await user.clear(name);
    await user.type(name, 'Avi');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await banner().findByText('Avi', { selector: 'bdi' })).toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'New learner name' }), 'Dana');
    await user.click(screen.getByRole('button', { name: 'Add learner' }));
    expect(await within(list).findByText('Dana')).toBeInTheDocument();
    expect(within(screen.getByRole('combobox', { name: 'Switch learner' })).getByRole('option', { name: 'Dana' })).toBeInTheDocument();
    expect((await listLearners()).map((l) => l.name)).toEqual(['Avi', 'Dana']);
    // Adding a learner does not switch to it.
    expect(banner().getByText('Avi', { selector: 'bdi' })).toBeInTheDocument();
  });

  it('exports and imports a learner through the Settings UI (round trip)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T12:00:00.000Z'));
    const me = await ensureDefaultLearner();
    const sefer = await addWord(me.id, input(SEFER, 'book', { root: 'ספר' }));
    const shalom = await addWord(me.id, input(SHALOM, 'hello', { partOfSpeech: 'phrase' }));
    const { blobs, downloads } = stubDownload();
    const user = await renderApp();

    await user.click(screen.getByRole('button', { name: 'Export my words' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]).toBe('shoresh-Me-2026-12-11.json');
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:shoresh-test'));
    expect(blobs[0]?.type).toBe('application/json');
    const text = await readBlob(blobs[0]!);
    const exported = JSON.parse(text) as ExportFile;
    expect(exported).toMatchObject({ app: 'shoresh', version: 1, learner: { id: me.id, name: 'Me' } });
    expect(exported.words.map((w) => w.hebrew).sort()).toEqual([SEFER, SHALOM].sort());
    expect(exported.reviews).toHaveLength(4);

    // Lose the words on this device, then import the file back.
    await deleteWord(sefer.id);
    await deleteWord(shalom.id);
    expect(await listWords(me.id)).toHaveLength(0);

    await user.upload(screen.getByLabelText('Import', { selector: 'input' }), jsonFile(text));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Imported Me: 2 words, 4 reviews, 0 stories.'),
    );
    // The learner name is bidi-isolated inside the English message.
    expect(within(screen.getByRole('status')).getByText('Me', { selector: 'bdi' })).toBeInTheDocument();

    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Words' }));
    await waitFor(() => expect(listedHebrew().sort()).toEqual([SEFER, SHALOM].sort()));
    const restored = await listWords(me.id);
    expect(restored.find((w) => w.id === sefer.id)).toEqual(sefer);
  });

  it('shows the error message for a file that is not a Shoresh export', async () => {
    const user = await renderApp();
    const importInput = screen.getByLabelText('Import', { selector: 'input' });

    await user.upload(importInput, jsonFile(JSON.stringify({ app: 'other', version: 1 })));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not a Shoresh export file');

    await user.upload(importInput, jsonFile('this is not json'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Not a Shoresh export file'));

    await user.upload(importInput, jsonFile(JSON.stringify({ app: 'shoresh', version: 2 })));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Unsupported export version'));
  });
});
