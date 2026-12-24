import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { db } from '../../data/db';
import type { PealimResult } from '../../domain/api';
import { conjugate } from '../../domain/morphology/conjugate';
import type { FormSlot } from '../../domain/morphology/types';
import type { Binyan } from '../../domain/types';

const lookUp = vi.hoisted(() => vi.fn<(word: string) => Promise<PealimResult>>());

vi.mock('../../data/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/apiClient')>();
  return { ...actual, api: { ...actual.api, lookUpPealim: (word: string) => lookUp(word) } };
});

beforeEach(async () => {
  lookUp.mockReset();
  await db.delete();
  await db.open();
});

async function renderAt(path: string) {
  const user = userEvent.setup();
  render(<App router="memory" initialPath={path} />);
  await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
  return user;
}

const hebrewOf = (binyan: Binyan, slot: FormSlot) => {
  const r = conjugate('כתב', binyan);
  const hebrew = r.ok ? r.conjugation.forms[slot]?.hebrew : undefined;
  if (!hebrew) throw new Error(`no ${binyan} ${slot}`);
  return hebrew;
};

/** The form item whose button is named by the Hebrew alone. */
const itemOf = (region: string, binyan: Binyan, slot: FormSlot) =>
  within(screen.getByRole('region', { name: region }))
    .getByRole('button', { name: hebrewOf(binyan, slot) })
    .closest('li') as HTMLElement;

const englishOf = (item: HTMLElement) => item.querySelector(':scope > .form-english:last-child')?.textContent;

async function pickHifil(user: ReturnType<typeof userEvent.setup>) {
  const list = await screen.findByRole('list', { name: 'Binyan' });
  await user.click(within(list).getByRole('button', { name: /^Hif'il/ }));
}

describe('the English line of each form on Build words', () => {
  it('shows it under each form of a built-in verb, outside the button', async () => {
    await renderAt('/build?root=כתב');
    await screen.findByRole('region', { name: 'Past' });
    expect(englishOf(itemOf('To ... (infinitive)', 'paal', 'infinitive'))).toBe('to write');
    expect(englishOf(itemOf('Past', 'paal', 'past1s'))).toBe('I wrote');
    expect(englishOf(itemOf('Future', 'paal', 'future3ms'))).toBe('he will write');
  });

  it('shows none without a known meaning, and shows it once Pealim confirms one', async () => {
    const user = await renderAt('/build?root=כתב');
    await pickHifil(user);
    const status = () => within(document.querySelector('.conjugation .word-status') as HTMLElement);
    await status().findByText('Possible word, not confirmed');
    expect(itemOf('Past', 'hifil', 'past1s')).toBeTruthy();
    expect(document.querySelector('.form-english')).toBeNull();

    lookUp.mockResolvedValue({
      word: 'x',
      matches: [{ hebrew: hebrewOf('hifil', 'infinitive'), transliteration: 'x', root: 'כ - ת - ב', partOfSpeech: "Verb – Hif'il", meaning: 'to dictate' }],
      others: [],
    });
    await user.click(status().getByRole('button', { name: 'Check on Pealim' }));
    await screen.findAllByText('I dictated');
    expect(englishOf(itemOf('Past', 'hifil', 'past1s'))).toBe('I dictated');
  });
});
