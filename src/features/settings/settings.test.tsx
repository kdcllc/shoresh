import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { addLearner, addWord, db, deleteWord, ensureDefaultLearner, getSetting, listLearners, listWords } from '../../data/db';
import { exportLearner } from '../../data/exportImport';
import { THEME_KEY } from '../../state/theme';
import { ToastProvider } from '../../components/Toast';
import { APP_BUILD, APP_VERSION, UPDATED_KEY } from '../../state/appUpdate';
import { whenIdle } from '../../state/busy';
import { UpdatedNotice } from './AboutSection';
import type { ExportFile, WordInput } from '../../domain/types';
import { openAccountMenu } from '../../../tests/helpers/accountMenu';

// Original test words with full niqqud.
const SEFER = 'סֵפֶר'; // book
const SHALOM = 'שָׁלוֹם'; // hello, peace

const OWNER_TEXT =
  'The person who runs Shoresh can see your email address, when you joined, the last day you used Shoresh, when your last change synced, how many sign-ins are active, and how many learners, words, reviews and stories you have. The admin page does not show the words or stories themselves.';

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

  it('has Open the guide, which opens the Guide page', async () => {
    const user = await renderApp();
    await user.click(screen.getByRole('link', { name: 'Open the guide' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Guide' })).toBeInTheDocument();
    expect(document.title).toBe('Guide · Shoresh');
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

  it('shows eight groups with the learner and data messages inside their own group', async () => {
    const user = await renderApp();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Appearance',
      'Hebrew',
      'Learners',
      'Your data',
      'Guide',
      'Usage recording',
      'What the owner can see',
      'About',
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
    expect(within(await openAccountMenu(user)).getByRole('option', { name: 'Dana' })).toBeInTheDocument();
    expect((await listLearners()).map((l) => l.name)).toEqual(['Avi', 'Dana']);
    // Adding a learner does not switch to it.
    expect(banner().getByText('Avi', { selector: 'bdi' })).toBeInTheDocument();
  });

  it('hands out the export file without ever putting a link with a file name into the page', async () => {
    const me = await ensureDefaultLearner();
    await addWord(me.id, input(SEFER, 'book'));
    const { downloads } = stubDownload();
    const user = await renderApp();
    expect(banner().getByText('Me', { selector: 'bdi' })).toBeInTheDocument();
    const seen: string[] = [];
    const watch = new MutationObserver((records) => {
      for (const r of records) {
        for (const n of Array.from(r.addedNodes)) {
          if (n instanceof Element && (n.matches('a[download]') || n.querySelector('a[download]'))) seen.push('added');
        }
        if (r.type === 'attributes' && r.target instanceof Element && r.target.matches('a[download]')) seen.push('attribute');
      }
    });
    watch.observe(document, { subtree: true, childList: true, attributes: true });
    await user.click(screen.getByRole('button', { name: 'Export my words' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:shoresh-test'));
    // Pending records are delivered here; none may name a download link.
    expect([...seen, ...watch.takeRecords().map(() => 'late')]).toEqual([]);
    expect(document.querySelector('a[download]')).toBeNull();
    watch.disconnect();
    expect(downloads[0]).toMatch(/^shoresh-Me-\d{4}-\d{2}-\d{2}\.json$/);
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

  describe('importing a learner who is not the active one', () => {
    async function fileOf(learnerId: string): Promise<File> {
      return jsonFile(JSON.stringify(await exportLearner(learnerId)));
    }

    it('names them, offers Switch to <name>, and changes nothing until it is pressed', async () => {
      const me = await ensureDefaultLearner();
      await new Promise((r) => setTimeout(r, 5));
      const dana = await addLearner('Dana');
      await addWord(dana.id, input(SEFER, 'book'));
      const file = await fileOf(dana.id);
      const user = await renderApp();
      const data = screen.getByRole('region', { name: 'Your data' });

      await user.upload(screen.getByLabelText('Import', { selector: 'input' }), file);
      const status = await within(data).findByRole('status');
      expect(status).toHaveTextContent('Imported Dana: 1 words, 2 reviews, 0 stories.');
      const button = within(status).getByRole('button', { name: 'Switch to Dana' });
      expect(within(button).getByText('Dana', { selector: 'bdi' })).toBeInTheDocument();
      // The active learner did not change by itself.
      expect(banner().getByText('Me', { selector: 'bdi' })).toBeInTheDocument();
      expect(me.id).not.toBe(dana.id);

      await user.click(button);
      expect(await banner().findByText('Dana', { selector: 'bdi' })).toBeInTheDocument();
      expect(within(data).queryByRole('button', { name: /Switch to/ })).toBeNull();
      expect(data.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(document.body);
      expect(within(data).getByRole('status')).toHaveTextContent('Switched to Dana.');
    });

    it('the message is scrolled into view again once the new learner\'s row has pushed it down', async () => {
      const me = await ensureDefaultLearner();
      const learner = { id: 'dana', name: 'Dana', createdAt: new Date().toISOString() };
      const file = jsonFile(JSON.stringify({ ...(await exportLearner(me.id)), learner, words: [], reviews: [], stories: [] }));
      const user = await renderApp();
      const scrolled: string[] = [];
      const proto = Element.prototype as { scrollIntoView?: unknown };
      const before = proto.scrollIntoView;
      proto.scrollIntoView = function (this: Element) {
        scrolled.push(this.textContent ?? '');
      };
      // The learner list refills only when released: the message is on screen before the new row.
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const original = db.learners.toArray.bind(db.learners);
      const spy = vi.spyOn(db.learners, 'toArray').mockImplementationOnce((async () => {
        await gate;
        return original();
      }) as unknown as typeof original);
      try {
        await user.upload(screen.getByLabelText('Import', { selector: 'input' }), file);
        expect(await screen.findByRole('button', { name: 'Switch to Dana' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Rename Dana' })).toBeNull();
        scrolled.length = 0;
        release();
        expect(await screen.findByRole('button', { name: 'Rename Dana' })).toBeInTheDocument();
        await waitFor(() => expect(scrolled.some((t) => t.includes('Imported Dana'))).toBe(true));
      } finally {
        spy.mockRestore();
        proto.scrollIntoView = before;
      }
    });

    it('the active learner\'s own file has no Switch button', async () => {
      const me = await ensureDefaultLearner();
      await addWord(me.id, input(SEFER, 'book'));
      const file = await fileOf(me.id);
      const user = await renderApp();
      await user.upload(screen.getByLabelText('Import', { selector: 'input' }), file);
      expect(await screen.findByText(/Imported/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Switch to/ })).toBeNull();
    });
  });

  describe('learner messages', () => {
    /** Adds Dana while the rename form of "Me" is open, so an old message is on screen next to it. */
    async function openRenameWithOldMessage() {
      const user = await renderApp();
      const learners = screen.getByRole('region', { name: 'Learners' });
      await user.click(screen.getByRole('button', { name: 'Rename Me' }));
      await user.type(screen.getByRole('textbox', { name: 'New learner name' }), 'Dana{Enter}');
      expect(await within(learners).findByRole('status')).toHaveTextContent('Added learner Dana.');
      return { user, learners };
    }

    it('Cancel clears an old learner message', async () => {
      const { user, learners } = await openRenameWithOldMessage();
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(within(learners).queryByRole('status')).toBeNull();
    });

    it('Save clears an old learner message, also when the name is empty and nothing new is announced', async () => {
      const { user, learners } = await openRenameWithOldMessage();
      await user.clear(screen.getByRole('textbox', { name: 'New name for Me' }));
      await user.click(screen.getByRole('button', { name: 'Save name' }));
      expect(screen.getByText('Enter a name.')).toBeInTheDocument();
      expect(within(learners).queryByRole('status')).toBeNull();
    });

    it('Add clears an old learner message, for an empty name and while the new learner is being saved', async () => {
      const user = await renderApp();
      const learners = screen.getByRole('region', { name: 'Learners' });
      await user.click(screen.getByRole('button', { name: 'Rename Me' }));
      await user.type(screen.getByRole('textbox', { name: 'New name for Me' }), 'x{Enter}');
      expect(await within(learners).findByRole('status')).toHaveTextContent('Renamed to Mex.');

      await user.click(screen.getByRole('button', { name: 'Add learner' }));
      expect(screen.getByText('Enter a name.')).toBeInTheDocument();
      expect(within(learners).queryByRole('status')).toBeNull();

      // A new old message, then an add that takes a moment.
      await user.type(screen.getByRole('textbox', { name: 'New learner name' }), 'Dana{Enter}');
      expect(await within(learners).findByRole('status')).toHaveTextContent('Added learner Dana.');
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const original = db.learners.add.bind(db.learners);
      vi.spyOn(db.learners, 'add').mockImplementationOnce((async (...args: Parameters<typeof original>) => {
        await Dexie.waitFor(gate);
        return original(...args);
      }) as typeof original);
      await user.type(screen.getByRole('textbox', { name: 'New learner name' }), 'Eli{Enter}');
      expect(within(learners).queryByRole('status')).toBeNull();
      release();
      expect(await within(learners).findByRole('status')).toHaveTextContent('Added learner Eli.');
    });
  });

  it('renaming one of eight learners keeps the page on its row: the message is not scrolled to', async () => {
    await ensureDefaultLearner();
    for (let i = 0; i < 7; i++) {
      await new Promise((r) => setTimeout(r, 2));
      await addLearner(`Learner ${i + 2}`);
    }
    const scrolled: string[] = [];
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) {
      scrolled.push(this.textContent ?? '');
    };
    try {
      const user = await renderApp();
      const learners = screen.getByRole('region', { name: 'Learners' });
      await user.click(screen.getByRole('button', { name: 'Rename Me' }));
      const name = screen.getByRole('textbox', { name: 'New name for Me' });
      await user.clear(name);
      await user.type(name, 'Avi{Enter}');
      const status = await within(learners).findByRole('status');
      expect(status).toHaveTextContent('Renamed to Avi.');
      // The renamed row's button has the focus; the message, far below, does not pull the page down.
      expect(await screen.findByRole('button', { name: 'Rename Avi' })).toHaveFocus();
      expect(scrolled.some((t) => t.includes('Renamed to'))).toBe(false);
    } finally {
      proto.scrollIntoView = before;
    }
  });
});

async function settleBusy() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('Settings: About', () => {
  const setOnline = (online: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);

  function fakeWorker(over: { installing?: object | null; update?: () => Promise<void> } = {}) {
    const registration = {
      installing: over.installing ?? null,
      waiting: null,
      update: vi.fn(over.update ?? (() => Promise.resolve())),
    };
    const container = Object.assign(new EventTarget(), {
      controller: {},
      register: vi.fn(() => Promise.resolve(registration)),
      getRegistration: vi.fn(() => Promise.resolve(registration)),
    });
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
    return registration;
  }

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    window.sessionStorage.clear();
  });

  it('ends with About, naming the version and the build', async () => {
    await renderApp();
    const sections = screen.getAllByRole('region');
    const about = screen.getByRole('region', { name: 'About' });
    expect(sections[sections.length - 1]).toBe(about);
    expect(within(about).getByText(`Version ${APP_VERSION} (${APP_BUILD})`)).toBeInTheDocument();
  });

  it('hides Check for updates in a browser without service workers', async () => {
    await renderApp();
    const about = screen.getByRole('region', { name: 'About' });
    expect(within(about).getByText(/^Version /)).toBeInTheDocument();
    expect(within(about).queryByRole('button')).not.toBeInTheDocument();
  });

  it('says you have the latest version', async () => {
    fakeWorker();
    const user = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(await screen.findByText('You have the latest version.')).toBeInTheDocument();
  });

  it('says Updating… when a new version is on its way', async () => {
    fakeWorker({ installing: {} });
    const user = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(await screen.findByText('Updating…')).toBeInTheDocument();
  });

  it('says the device is offline', async () => {
    const registration = fakeWorker();
    setOnline(false);
    const user = await renderApp();
    await user.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
    expect(registration.update).not.toHaveBeenCalled();
  });

  it('shows "Updated to version X" once after an update reload', async () => {
    window.sessionStorage.setItem(UPDATED_KEY, '1');
    const { unmount } = render(
      <ToastProvider>
        <UpdatedNotice />
      </ToastProvider>,
    );
    expect(await screen.findByText(`Updated to version ${APP_VERSION} (${APP_BUILD})`)).toBeInTheDocument();
    expect(window.sessionStorage.getItem(UPDATED_KEY)).toBeNull();
    unmount();
    render(
      <ToastProvider>
        <UpdatedNotice />
      </ToastProvider>,
    );
    await settleBusy();
    expect(screen.queryByText(/Updated to version/)).not.toBeInTheDocument();
  });

  it('holds back an update while a new learner name is typed, and lets it go when it is cleared', async () => {
    const user = await renderApp();
    const idle = vi.fn();
    const name = screen.getByRole('textbox', { name: 'New learner name' });
    await user.type(name, 'Dana');
    whenIdle(idle);
    await settleBusy();
    expect(idle).not.toHaveBeenCalled();
    await user.clear(name);
    await settleBusy();
    expect(idle).toHaveBeenCalledTimes(1);
  });

  it('holds back an update while a learner is being renamed, and lets it go on Cancel', async () => {
    const user = await renderApp();
    const idle = vi.fn();
    await user.click(screen.getByRole('button', { name: 'Rename Me' }));
    await settleBusy();
    whenIdle(idle);
    await settleBusy();
    expect(idle).toHaveBeenCalledTimes(1); // opened but unchanged: nothing is lost by a reload
    await user.type(screen.getByRole('textbox', { name: 'New name for Me' }), 'x');
    const held = vi.fn();
    whenIdle(held);
    await settleBusy();
    expect(held).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await settleBusy();
    expect(held).toHaveBeenCalledTimes(1);
  });
});

describe('What the owner can see', () => {
  it('has its own section with the owner text, beside the usage recording', async () => {
    await renderApp();
    const section = screen.getByRole('region', { name: 'What the owner can see' });
    expect(section).toHaveTextContent(OWNER_TEXT);
    expect(screen.getByRole('region', { name: 'Usage recording' }).nextElementSibling).toBe(section);
  });
});

describe('Usage recording', () => {
  it('has its own section with the facts and the link to the Microsoft statement', async () => {
    await renderApp();
    const section = screen.getByRole('region', { name: 'Usage recording' });
    expect(section).toHaveTextContent('Shoresh uses Microsoft Clarity to see how it is used');
    expect(section).toHaveTextContent('All text on the screen is hidden');
    expect(within(section).getByRole('link', { name: /Microsoft privacy statement/ })).toHaveAttribute('href', 'https://privacy.microsoft.com/privacystatement');
  });

  it('names the Rename button and the rename field from text on the page, not from an attribute', async () => {
    const user = await renderApp();
    const button = screen.getByRole('button', { name: 'Rename Me' });
    expect(button).not.toHaveAttribute('aria-label');
    await user.click(button);
    const field = screen.getByRole('textbox', { name: 'New name for Me' });
    expect(field).not.toHaveAttribute('aria-label');
  });
});
