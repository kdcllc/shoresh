// End-to-end flow of the root builder: the whole <App router="memory" /> with fake-indexeddb
// (tests/setup.ts) and user-event. A learner opens a root, builds a verb, checks it on Pealim,
// adds it and finds it in Words; Help leads to the builder too. The Pealim lookup is a fake
// API client, so nothing here touches the network.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { db, ensureDefaultLearner, listWords } from '../src/data/db';
import type { PealimEntry, PealimResult } from '../src/domain/api';
import { conjugate } from '../src/domain/morphology/conjugate';
import { verbQueries } from '../src/domain/morphology/pealimMatch';
import { lookupRandom } from '../src/features/words/PealimLookup';

const lookUp = vi.hoisted(() => vi.fn<(word: string) => Promise<PealimResult>>());

vi.mock('../src/data/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/apiClient')>();
  return { ...actual, api: { ...actual.api, lookUpPealim: (word: string) => lookUp(word) } };
});

const realRandom = lookupRandom.next;

/** The pointed infinitive the engine builds for a root in a binyan: what Pealim is asked about. */
function infinitive(root: string, binyan: 'hifil' | 'paal'): string {
  const r = conjugate(root, binyan);
  if (!r.ok) throw new Error(`no ${binyan} for ${root}`);
  return r.conjugation.forms.infinitive?.hebrew ?? '';
}

function verbEntry(hebrew: string, root: string, binyan: string, meaning: string): PealimEntry {
  return { hebrew, transliteration: 'x', root, partOfSpeech: `Verb – ${binyan}`, meaning };
}

beforeEach(async () => {
  lookupRandom.next = () => 0;
  lookUp.mockReset();
  lookUp.mockImplementation((word) => Promise.resolve({ word, matches: [], others: [] }));
  await db.delete();
  await db.open();
});

afterEach(() => {
  lookupRandom.next = realRandom;
});

/** The status of the open verb, above its table. */
const openStatus = () => within(document.querySelector('.conjugation .word-status') as HTMLElement);

async function start(path: string): Promise<UserEvent> {
  const user = userEvent.setup();
  render(<App router="memory" initialPath={path} />);
  await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
  return user;
}

describe('building a verb from a root', () => {
  it('goes from the root page to the builder, checks the verb on Pealim, adds it and finds it in Words under its root', async () => {
    const user = await start('/roots/כתב');
    await user.click(await screen.findByRole('link', { name: 'Build verbs and nouns' }));
    await screen.findByRole('heading', { level: 1, name: 'Build words' });
    await screen.findByRole('tab', { name: 'Verbs' });

    // Hif'il of כתב is not a built-in word: possible, not confirmed, and it cannot be added yet.
    const binyanList = await screen.findByRole('list', { name: 'Binyan' });
    await user.click(within(binyanList).getByRole('button', { name: /^Hif'il/ }));
    expect(await openStatus().findByText('Possible word, not confirmed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to my words' })).toBeNull();
    expect(lookUp).not.toHaveBeenCalled();

    const hebrew = infinitive('כתב', 'hifil');
    lookUp.mockResolvedValue({ word: 'x', matches: [verbEntry(hebrew, 'כ - ת - ב', "Hif'il", 'to dictate')], others: [] });
    await user.click(screen.getByRole('button', { name: 'Check on Pealim' }));
    expect(await openStatus().findByText('Found on Pealim')).toBeInTheDocument();
    const asked = conjugate('כתב', 'hifil');
    if (!asked.ok) throw new Error('no hifil');
    expect(lookUp.mock.calls.map(([w]) => w)).toEqual([verbQueries(asked.conjugation)[0]]);

    await user.click(screen.getByRole('button', { name: 'Add to my words' }));
    const learner = await ensureDefaultLearner();
    await waitFor(async () => expect(await listWords(learner.id)).toHaveLength(1));

    // What is stored: the Hebrew, the root, the source and both review cards.
    const [saved] = await listWords(learner.id);
    expect(saved?.hebrew.normalize('NFC')).toBe(hebrew.normalize('NFC'));
    expect(saved?.root).toBe('כתב');
    expect(saved?.source).toBe('Pealim');
    expect(saved?.english).toBe('to dictate');
    expect(saved?.binyan).toBe('hifil');
    const cards = await db.reviews.where('wordId').equals(saved?.id ?? '').toArray();
    expect(cards.map((c) => c.direction).sort()).toEqual(['en-he', 'he-en']);
    expect(screen.queryByRole('button', { name: 'Add to my words' })).toBeNull();

    // Words lists it with a chip for its root.
    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Words' }));
    await screen.findByRole('heading', { level: 1, name: 'Words' });
    const item = (await screen.findByText(hebrew, { selector: '.word-hebrew', exact: false })).closest('li') as HTMLElement;
    expect(within(item).getByText('to dictate')).toBeInTheDocument();
    expect(item.querySelector('a.root-chip')?.textContent).toBe('Root כ־ת־ב');
  });

  it('adds nothing when Pealim does not know the verb', async () => {
    const user = await start('/build?root=כתב&binyan=hifil');
    await user.click(await screen.findByRole('button', { name: 'Check on Pealim' }));
    expect(await screen.findByText('Not found on Pealim with this spelling. It may still exist.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to my words' })).toBeNull();
    expect(await listWords((await ensureDefaultLearner()).id)).toEqual([]);
  });

  it('leads from Help to the builder with a root already built', async () => {
    const user = await start('/settings');
    await user.click(await screen.findByRole('link', { name: 'Open Help' }));
    await screen.findByRole('heading', { level: 1, name: 'Help' });
    await user.click(screen.getByRole('link', { name: 'Build words from a root' }));
    await screen.findByRole('heading', { level: 1, name: 'Build words' });
    await screen.findByRole('tab', { name: 'Verbs' });
    expect(screen.getByLabelText('Root')).toHaveValue('כתב');
    expect((await screen.findAllByText(infinitive('כתב', 'paal'))).length).toBeGreaterThan(0);
    expect(lookUp).not.toHaveBeenCalled();
  });
});
