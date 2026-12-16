// The Look up words tab: parsing the box, pacing, waiting, stopping and failures, with a fake
// API client (no network) and fake timers. Entries are made up.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { ApiError } from '../../data/apiClient';
import { db } from '../../data/db';
import type { PealimEntry, PealimResult } from '../../domain/api';
import { LOOKUP_GAP_MS, lookupRandom, MAX_LOOKUP_WORDS, MAX_RETRIES, parseLookupWords } from './PealimLookup';

const lookUp = vi.hoisted(() => vi.fn<(word: string) => Promise<PealimResult>>());

vi.mock('../../data/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/apiClient')>();
  return { ...actual, api: { ...actual.api, lookUpPealim: (word: string) => lookUp(word) } };
});

const CHEDER = 'חֶדֶר';

function entry(meaning: string, overrides: Partial<PealimEntry> = {}): PealimEntry {
  return {
    hebrew: CHEDER,
    transliteration: 'cheder',
    root: 'ח - ד - ר',
    partOfSpeech: 'Noun – masculine',
    meaning,
    ...overrides,
  };
}

/** A made-up Hebrew spelling for each searched word, so two words never share one. */
function hebrewFor(word: string): string {
  return Array.from(word, (ch) => String.fromCharCode(0x5d0 + (ch.charCodeAt(0) % 27))).join('');
}

function found(word: string): PealimResult {
  return { word, matches: [entry(word, { hebrew: hebrewFor(word) })], others: [] };
}

const realRandom = lookupRandom.next;

beforeEach(async () => {
  lookupRandom.next = () => 0;
  lookUp.mockReset();
  lookUp.mockImplementation((word) => Promise.resolve(found(word)));
  await db.delete();
  await db.open();
});

afterEach(() => {
  lookupRandom.next = realRandom;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('parseLookupWords', () => {
  it('splits at commas and new lines, trims, drops blanks and repeats', () => {
    expect(parseLookupWords(' dog ,cat\n\n  Dog\n, ice  cream ').map((w) => w.word)).toEqual(['dog', 'cat', 'ice cream']);
  });

  it('keeps a phrase together and Hebrew as typed', () => {
    expect(parseLookupWords(`to run\n${CHEDER}`).map((w) => w.word)).toEqual(['to run', CHEDER]);
  });

  it('counts a repeat in another case once', () => {
    expect(parseLookupWords('Dog, dog, DOG')).toHaveLength(1);
  });
});

async function renderLookup() {
  render(<App router="memory" initialPath="/words/import" />);
  await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
  await screen.findByRole('textbox', { name: 'Words to look up' });
  // Timers are faked only now, so the app and the database load on real time.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
}

function box(): HTMLTextAreaElement {
  return screen.getByRole('textbox', { name: 'Words to look up' });
}

async function typeAndLookUp(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const calls = () => lookUp.mock.calls.map(([word]) => word);

describe('looking up words', () => {
  it('asks for one word at a time, at least a second apart, and shows progress', async () => {
    await renderLookup();
    await typeAndLookUp('dog, cat');
    expect(calls()).toEqual(['dog']);
    expect(screen.getByRole('status')).toHaveTextContent('Looking up 2 of 2: cat');
    expect(screen.getByRole('progressbar', { name: 'Lookup progress' })).toHaveAttribute('aria-valuenow', '1');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();

    await advance(LOOKUP_GAP_MS - 1);
    expect(calls()).toEqual(['dog']);
    await advance(1);
    expect(calls()).toEqual(['dog', 'cat']);
    expect(screen.getByRole('status')).toHaveTextContent('Looked up 2 of 2 words; 2 with matches.');
    expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument();
  });

  it('looks up on Enter, and Shift+Enter does not', async () => {
    await renderLookup();
    fireEvent.change(box(), { target: { value: 'dog' } });
    await act(async () => {
      fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true });
    });
    expect(calls()).toEqual([]);
    await act(async () => {
      fireEvent.keyDown(box(), { key: 'Enter' });
    });
    expect(calls()).toEqual(['dog']);
  });

  it(`sends nothing and says so for more than ${MAX_LOOKUP_WORDS} words`, async () => {
    await renderLookup();
    const many = Array.from({ length: MAX_LOOKUP_WORDS + 1 }, (_, i) => `word${i}`).join(', ');
    await typeAndLookUp(many);
    expect(screen.getByRole('alert')).toHaveTextContent(`Look up at most ${MAX_LOOKUP_WORDS} words at a time. You typed 21.`);
    expect(box()).toHaveAccessibleDescription(/at most 20/);
    await advance(5000);
    expect(lookUp).not.toHaveBeenCalled();
  });

  it('ticks the best match, lists others under "Other results" unticked, and says when nothing matches', async () => {
    lookUp.mockImplementation((word) =>
      Promise.resolve(
        word === 'room'
          ? { word, matches: [entry('room'), entry('room (rare)', { hebrew: 'חָדָר' })], others: [entry('chamber')] }
          : { word, matches: [], others: [] },
      ),
    );
    await renderLookup();
    await typeAndLookUp('room, zzz');
    await advance(LOOKUP_GAP_MS);

    const boxes = screen.getAllByRole('checkbox');
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([true, false, false]);
    expect(screen.getByRole('heading', { level: 4, name: 'Other results' })).toBeInTheDocument();
    expect(screen.getByText('No match for this word on Pealim.')).toBeInTheDocument();
    const first = boxes[0] as HTMLElement;
    const item = first.closest('li') as HTMLElement;
    expect(item).toHaveTextContent('cheder');
    expect(item).toHaveTextContent('Noun – masculine');
    expect(item.querySelectorAll('[lang="he"][dir="rtl"]')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Add 1 word' })).toBeEnabled();
  });
});

describe('waiting when Pealim is busy', () => {
  it('waits as told and tries the same word again', async () => {
    lookUp.mockRejectedValueOnce(new ApiError(429, 'too-many', 7));
    await renderLookup();
    await typeAndLookUp('dog');
    expect(screen.getByRole('status')).toHaveTextContent('Pealim asked us to wait. Trying dog again in 7 seconds');
    await advance(6999);
    expect(calls()).toEqual(['dog']);
    await advance(1);
    expect(calls()).toEqual(['dog', 'dog']);
    expect(screen.getByRole('status')).toHaveTextContent('Looked up 1 of 1 word; 1 with matches.');
  });

  it(`tries a word again at most ${MAX_RETRIES} times, then goes on to the next word`, async () => {
    lookUp.mockImplementation((word) =>
      word === 'dog' ? Promise.reject(new ApiError(429, 'too-many', 1)) : Promise.resolve(found(word)),
    );
    await renderLookup();
    await typeAndLookUp('dog, cat');
    await advance(30_000);
    expect(calls()).toEqual(['dog', 'dog', 'dog', 'dog', 'cat']);
    const dog = screen.getByRole('heading', { level: 3, name: 'dog' }).closest('section') as HTMLElement;
    expect(dog).toHaveTextContent('Could not look up this word. Pealim is busy right now.');
    expect(screen.getByRole('alert')).toHaveTextContent('docs/IMPORT.md');
    expect(screen.getByRole('button', { name: 'Look up the rest (1)' })).toBeInTheDocument();
  });
});

describe('stopping', () => {
  it('Stop ends the run, keeps what was found, and the rest can be looked up later', async () => {
    await renderLookup();
    await typeAndLookUp('dog, cat, fish');
    expect(calls()).toEqual(['dog']);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    });
    await advance(5000);
    expect(calls()).toEqual(['dog']);
    expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Not looked up yet.')).toHaveLength(2);
    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(screen.getByRole('status')).toHaveTextContent('Looked up 1 of 3 words; 1 with matches. 2 not looked up yet.');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Look up the rest (2)' }));
    });
    await advance(LOOKUP_GAP_MS);
    expect(calls()).toEqual(['dog', 'cat', 'fish']);
  });

  it('Stop during a wait for Pealim leaves that word to retry', async () => {
    lookUp.mockRejectedValueOnce(new ApiError(429, 'too-many', 30));
    await renderLookup();
    await typeAndLookUp('dog');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    });
    await advance(60_000);
    expect(calls()).toEqual(['dog']);
    expect(screen.getByRole('button', { name: 'Look up the rest (1)' })).toBeInTheDocument();
  });
});

describe('when Pealim cannot be reached', () => {
  it.each([
    ['pealim-refused', /Pealim refused the request/],
    ['offline', /You are offline/],
    ['signed-out', /Sign in again, then retry/],
    ['not-configured', /not set up on this server/],
  ] as const)('%s stops the run, keeps earlier words and names the other ways', async (code, message) => {
    lookUp.mockImplementation((word) =>
      word === 'cat' ? Promise.reject(new ApiError(code === 'offline' ? 0 : 403, code)) : Promise.resolve(found(word)),
    );
    await renderLookup();
    await typeAndLookUp('dog, cat, fish');
    await advance(10_000);
    expect(calls()).toEqual(['dog', 'cat']);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(alert).toHaveTextContent('Paste or file tab');
    expect(alert).toHaveTextContent('docs/IMPORT.md');
    // dog stays usable; fish waits for a retry.
    expect(screen.getByRole('button', { name: 'Add 1 word' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Look up the rest (2)' })).toBeInTheDocument();
    if (code === 'signed-out') expect(screen.queryByRole('link', { name: /sign in/i })).not.toBeInTheDocument();
  });

  it('the Open Paste or file button switches tabs', async () => {
    lookUp.mockRejectedValue(new ApiError(403, 'pealim-refused'));
    await renderLookup();
    await typeAndLookUp('dog');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open Paste or file' }));
    });
    expect(screen.getByRole('tab', { name: 'Paste or file' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('textbox', { name: 'Paste words' })).toBeInTheDocument();
  });

  it('a word that fails on its own does not stop the others', async () => {
    lookUp.mockImplementation((word) =>
      word === 'dog' ? Promise.reject(new ApiError(502, 'pealim-failed')) : Promise.resolve(found(word)),
    );
    await renderLookup();
    await typeAndLookUp('dog, cat');
    await advance(LOOKUP_GAP_MS);
    expect(calls()).toEqual(['dog', 'cat']);
    expect(screen.getByRole('alert')).toHaveTextContent('Some words could not be looked up.');
  });
});

describe('tabs keep their state', () => {
  it('keeps the typed words and results after a visit to the other tab', async () => {
    await renderLookup();
    await typeAndLookUp('dog');
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Paste or file' }));
    });
    expect(screen.queryByRole('textbox', { name: 'Words to look up' })).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Look up words' }));
    });
    expect(box()).toHaveValue('dog');
    expect(screen.getByRole('heading', { level: 3, name: 'dog' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeChecked();
  });
});

describe('the status line and headings with Hebrew words', () => {
  it('shows a Hebrew word in the status line through HebrewText, while looking up and while waiting', async () => {
    lookUp.mockRejectedValueOnce(new ApiError(429, 'too-many', 7));
    await renderLookup();
    await typeAndLookUp(CHEDER);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Trying');
    expect(status.querySelector('[lang="he"][dir="rtl"]')).toHaveTextContent(CHEDER);
    await advance(7000);
    // The second try is answered at once; look at the status of a run with a request in flight.
    lookUp.mockReset();
    lookUp.mockImplementation(() => new Promise<PealimResult>(() => undefined));
    await typeAndLookUp(`${CHEDER}, חָדָר`);
    await advance(0);
    expect(screen.getByRole('status')).toHaveTextContent('Looking up');
    expect(screen.getByRole('status').querySelector('[lang="he"][dir="rtl"]')).not.toBeNull();
  });

  it('names each Hebrew word region by its own word', async () => {
    await renderLookup();
    await typeAndLookUp(`${CHEDER}, חָדָר`);
    await advance(LOOKUP_GAP_MS);
    const regions = screen.getAllByRole('region');
    expect(regions).toHaveLength(2);
    expect(regions.map((r) => r.getAttribute('aria-labelledby'))).toEqual([
      expect.stringMatching(/word0$/),
      expect.stringMatching(/word1$/),
    ]);
    expect(screen.getByRole('region', { name: CHEDER })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'חָדָר' })).toBeInTheDocument();
  });
});

describe('what a stopped or long wait does', () => {
  it('stops the run when Pealim asks for more than a minute', async () => {
    lookUp.mockRejectedValueOnce(new ApiError(429, 'too-many', 3600));
    await renderLookup();
    await typeAndLookUp('dog, cat');
    await advance(10_000);
    expect(calls()).toEqual(['dog']);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'You have looked up as many words as one account can today. Try again tomorrow.',
    );
    // Pasting, the other way, is offered once ("Paste or file" is the name of the tab).
    expect(screen.getByRole('alert').textContent?.match(/\bpaste\b/g)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Look up the rest (2)' })).toBeInTheDocument();
  });

  it('shows "Stopping…" at once, keeps the button disabled until the request ends, then focuses the status line', async () => {
    let finish: (r: PealimResult) => void = () => undefined;
    lookUp.mockImplementationOnce(() => new Promise<PealimResult>((resolve) => (finish = resolve)));
    await renderLookup();
    await typeAndLookUp('dog, cat');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    });
    expect(screen.getByRole('button', { name: 'Stopping…' })).toBeDisabled();
    await advance(5000);
    expect(screen.getByRole('button', { name: 'Stopping…' })).toBeDisabled();
    await act(async () => {
      finish(found('dog'));
    });
    await advance(0);
    expect(screen.queryByRole('button', { name: /Stop/ })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveFocus();
    expect(calls()).toEqual(['dog']);
  });

  it('says it is stopping while the current word is awaited, then what was looked up', async () => {
    let finish: (r: PealimResult) => void = () => undefined;
    lookUp.mockImplementationOnce(() => new Promise<PealimResult>((resolve) => (finish = resolve)));
    await renderLookup();
    await typeAndLookUp('dog, cat');
    expect(screen.getByRole('status')).toHaveTextContent('Looking up 1 of 2: dog');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    });
    expect(screen.getByRole('status')).toHaveTextContent(/^Stopping after the current word…$/);
    await act(async () => {
      finish(found('dog'));
    });
    expect(screen.getByRole('status')).toHaveTextContent('Looked up 1 of 2 words');
  });

  it('leaves focus in the box when a stopped run ends while the learner types', async () => {
    let finish: (r: PealimResult) => void = () => undefined;
    lookUp.mockImplementationOnce(() => new Promise<PealimResult>((resolve) => (finish = resolve)));
    await renderLookup();
    await typeAndLookUp('dog, cat');
    const stop = screen.getByRole('button', { name: 'Stop' });
    stop.focus();
    await act(async () => {
      fireEvent.click(stop);
    });
    box().focus();
    expect(screen.getByRole('button', { name: 'Stopping…' })).toBeInTheDocument();
    await act(async () => {
      finish(found('dog'));
    });
    expect(screen.queryByRole('button', { name: /Stop/ })).not.toBeInTheDocument();
    expect(box()).toHaveFocus();
  });

  it('focuses the status line as soon as Stop is pressed, before the request ends', async () => {
    lookUp.mockImplementationOnce(() => new Promise<PealimResult>(() => undefined));
    await renderLookup();
    await typeAndLookUp('dog, cat');
    const stop = screen.getByRole('button', { name: 'Stop' });
    stop.focus();
    fireEvent.click(stop);
    expect(screen.getByRole('button', { name: 'Stopping…' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveFocus();
  });

  it('Safari: the end of a stopped run moves nothing when the learner ticks a box meanwhile', async () => {
    await renderLookup();
    await typeAndLookUp('dog, cat');
    let finish: (r: PealimResult) => void = () => undefined;
    lookUp.mockImplementationOnce(() => new Promise<PealimResult>((resolve) => (finish = resolve)));
    await advance(LOOKUP_GAP_MS);
    expect(calls()).toEqual(['dog', 'cat']);

    // Safari gives neither the button nor the box focus: it goes to <main>.
    const main = screen.getByRole('main');
    main.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    main.focus();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Stopping…' })).toBeInTheDocument();
    await act(async () => {
      finish(found('cat'));
    });
    expect(screen.queryByRole('button', { name: /Stop/ })).not.toBeInTheDocument();
    expect(main).toHaveFocus();
  });

  it('moves focus to the status line when the rest is looked up', async () => {
    await renderLookup();
    await typeAndLookUp('dog, cat');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    });
    const rest = screen.getByRole('button', { name: 'Look up the rest (1)' });
    rest.focus();
    await act(async () => {
      fireEvent.click(rest);
    });
    expect(screen.getByRole('status')).toHaveFocus();
  });

  it('Open Paste or file puts focus in the paste box', async () => {
    lookUp.mockRejectedValue(new ApiError(403, 'pealim-refused'));
    await renderLookup();
    await typeAndLookUp('dog');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open Paste or file' }));
    });
    expect(screen.getByRole('textbox', { name: 'Paste words' })).toHaveFocus();
  });

  it('keeps focus in the box when a keyboard key is tapped while words are being added', async () => {
    await renderLookup();
    await typeAndLookUp('dog');
    await advance(10_000);
    fireEvent.click(screen.getByRole('button', { name: 'Hebrew keyboard: Words to look up' }));
    box().focus();
    // Saving uses the database, which needs real time.
    vi.useRealTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add 1 word' }));
      // A tap on a key counts as moving on, although the keyboard stops it before `document`.
      fireEvent.click(screen.getByRole('button', { name: 'bet' }));
    });
    // The words were added, and focus did not follow them to the link.
    expect(await screen.findByText(/^Added 1 word\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start review' })).not.toHaveFocus();
    expect(box()).toHaveFocus();
  });
});

describe('sharing the server with other learners', () => {
  it('spaces the words 2 to 3 seconds apart for the rest of a run after the first "too many"', async () => {
    lookUp.mockRejectedValueOnce(new ApiError(429, 'too-many', 1));
    await renderLookup();
    await typeAndLookUp('dog, cat, fish');
    // dog is tried again after 1 s; cat follows 2 s after that request.
    await advance(999);
    expect(calls()).toEqual(['dog']);
    await advance(1);
    expect(calls()).toEqual(['dog', 'dog']);
    await advance(1999);
    expect(calls()).toEqual(['dog', 'dog']);
    await advance(1);
    expect(calls()).toEqual(['dog', 'dog', 'cat']);
    await advance(2000);
    expect(calls()).toEqual(['dog', 'dog', 'cat', 'fish']);
  });

  it('adds the random part to both the wait and the gap', async () => {
    lookupRandom.next = () => 0.5;
    lookUp.mockRejectedValueOnce(new ApiError(429, 'too-many', 1));
    await renderLookup();
    await typeAndLookUp('dog, cat');
    await advance(1499);
    expect(calls()).toEqual(['dog']);
    await advance(1);
    expect(calls()).toEqual(['dog', 'dog']);
    await advance(2499);
    expect(calls()).toEqual(['dog', 'dog']);
    await advance(1);
    expect(calls()).toEqual(['dog', 'dog', 'cat']);
  });

  it('adds a random part of up to two seconds to the one-second gap', async () => {
    lookupRandom.next = () => 0.5;
    await renderLookup();
    await typeAndLookUp('dog, cat');
    await advance(1999);
    expect(calls()).toEqual(['dog']);
    await advance(1);
    expect(calls()).toEqual(['dog', 'cat']);
  });

  it('keeps the one-second gap in a run that was never told to wait', async () => {
    await renderLookup();
    await typeAndLookUp('dog, cat');
    await advance(LOOKUP_GAP_MS);
    expect(calls()).toEqual(['dog', 'cat']);
  });
});

describe('ticked entries and a new lookup', () => {
  it('keeps earlier words with unsaved ticks above the new results, and drops the others', async () => {
    await renderLookup();
    await typeAndLookUp('dog, cat');
    await advance(LOOKUP_GAP_MS);
    // Untick cat: it has no choice left, dog keeps its tick.
    fireEvent.click(screen.getAllByRole('checkbox')[1] as HTMLElement);
    await typeAndLookUp('fish');
    await advance(LOOKUP_GAP_MS);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['dog', 'fish']);
    expect(screen.getAllByRole('checkbox').map((b) => (b as HTMLInputElement).checked)).toEqual([true, true]);
    expect(screen.getByRole('button', { name: 'Add 2 words' })).toBeEnabled();
  });

  it('counts only the words of the current lookup, not the earlier ones kept', async () => {
    await renderLookup();
    await typeAndLookUp('dog, cat');
    await advance(LOOKUP_GAP_MS);
    await typeAndLookUp('fish, dog, bird');
    // dog is typed again, so it is part of this lookup; cat is kept for its tick only.
    expect(screen.getByRole('progressbar', { name: 'Lookup progress' })).toHaveAttribute('aria-valuemax', '3');
    await advance(LOOKUP_GAP_MS);
    expect(screen.getByRole('status')).toHaveTextContent('Looking up 3 of 3: bird');
    await advance(LOOKUP_GAP_MS);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['cat', 'fish', 'dog', 'bird']);
    expect(screen.getByRole('status')).toHaveTextContent('Looked up 3 of 3 words; 3 with matches.');
  });

  it('does not look an earlier word up again when it is typed again', async () => {
    await renderLookup();
    await typeAndLookUp('dog');
    await typeAndLookUp('dog, cat');
    await advance(LOOKUP_GAP_MS);
    expect(calls()).toEqual(['dog', 'cat']);
  });
});

describe('one word per spelling', () => {
  it('within a search, marks the other entries of a ticked spelling and frees them when it is unticked', async () => {
    lookUp.mockImplementation((word) =>
      Promise.resolve({ word, matches: [entry('room'), entry('chamber')], others: [] }),
    );
    await renderLookup();
    await typeAndLookUp('room');
    const [first, second] = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect([first?.checked, second?.checked, second?.disabled]).toEqual([true, false, true]);
    expect(screen.getByText('Same spelling as a ticked word')).toBeInTheDocument();
    expect(second).toHaveAccessibleDescription('Same spelling as a ticked word');
    expect(screen.getByRole('button', { name: 'Add 1 word' })).toBeEnabled();

    fireEvent.click(first as HTMLElement);
    expect(second?.disabled).toBe(false);
    expect(screen.queryByText('Same spelling as a ticked word')).not.toBeInTheDocument();
    fireEvent.click(second as HTMLElement);
    expect([first?.checked, first?.disabled, second?.checked]).toEqual([false, true, true]);
    expect(screen.getByRole('button', { name: 'Add 1 word' })).toBeEnabled();
  });

  it('across searches, does not tick a second entry of a spelling that is ticked', async () => {
    lookUp.mockImplementation((word) => Promise.resolve({ word, matches: [entry(word)], others: [] }));
    await renderLookup();
    await typeAndLookUp('dog, cat');
    await advance(LOOKUP_GAP_MS);
    const [first, second] = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect([first?.checked, second?.checked, second?.disabled]).toEqual([true, false, true]);
    expect(screen.getByRole('button', { name: 'Add 1 word' })).toBeEnabled();
    fireEvent.click(first as HTMLElement);
    expect(second?.disabled).toBe(false);
    expect(screen.getByRole('button', { name: 'Add words' })).toBeDisabled();
  });
});

describe('entry details', () => {
  it('shows a root with maqaf, and one that cannot be read as it comes', async () => {
    lookUp.mockImplementation((word) =>
      Promise.resolve({
        word,
        matches: [entry('room', { root: 'ח - ד - ר' }), entry('chamber', { hebrew: 'חָדָר', root: 'x ?' })],
        others: [],
      }),
    );
    await renderLookup();
    await typeAndLookUp('room');
    const items = Array.from(document.querySelectorAll('.lookup-entry'));
    expect(items[0]).toHaveTextContent('Root ח־ד־ר');
    expect(items[1]).toHaveTextContent('Root x ?');
    expect(items[1]?.querySelectorAll('[lang="he"][dir="rtl"]')).toHaveLength(2);
  });

  it('reads "Add words" and is disabled with nothing ticked', async () => {
    await renderLookup();
    await typeAndLookUp('dog');
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('button', { name: 'Add words' })).toBeDisabled();
  });
});
