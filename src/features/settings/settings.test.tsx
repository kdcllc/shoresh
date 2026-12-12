import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { addWord, db, deleteWord, ensureDefaultLearner, getSetting, listLearners, listWords } from '../../data/db';
import type { ExportFile, WordInput } from '../../domain/types';

// Original test words with full niqqud.
const SEFER = 'סֵפֶר'; // book
const SHALOM = 'שָׁלוֹם'; // hello, peace

const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

beforeEach(async () => {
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
