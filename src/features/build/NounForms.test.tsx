// The "book of" and "my book" forms on the Nouns tab: which nouns get them, what they show, and adding one.
// The engine is replaced by small fixed forms; its own tests hold the real ones.

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { db, ensureDefaultLearner, listWords, setSetting } from '../../data/db';
import type { PealimResult } from '../../domain/api';
import type { NounForms, NounToInflect } from '../../domain/morphology/nounForms';
import { buildNouns } from '../../domain/morphology/nouns';
import { RULE_NOTES } from '../../domain/morphology/ruleNotes';

const SEFER = 'סֵפֶר';
const SIFRI = 'סִפְרִי';

const { lookUp, inflect, saving } = vi.hoisted(() => ({
  lookUp: vi.fn<(word: string) => Promise<PealimResult>>(),
  inflect: vi.fn<(noun: NounToInflect) => NounForms | null>(),
  saving: { fail: false, calls: 0, gate: null as Promise<void> | null },
}));

vi.mock('../../domain/morphology/nounForms', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../domain/morphology/nounForms')>()),
  inflectNoun: (noun: NounToInflect) => inflect(noun),
  nounFormEnglish: (slot: string, english: string) =>
    ({ 's.construct': `${english} of`, 's.1s': `my ${english}`, 's.3ms': `his ${english}`, 'p.1s': `my ${english}s` })[slot] ?? `${slot} ${english}`,
}));

vi.mock('../../data/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/apiClient')>();
  return { ...actual, api: { ...actual.api, lookUpPealim: (word: string) => lookUp(word) } };
});

vi.mock('../../data/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/db')>();
  return {
    ...actual,
    addWord: async (...args: Parameters<typeof actual.addWord>) => {
      saving.calls += 1;
      if (saving.gate) await saving.gate;
      if (saving.fail) throw new Error('disk full');
      return actual.addWord(...args);
    },
  };
});

const FORMS: NounForms = {
  plural: 'סְפָרִים',
  forms: {
    's.construct': { hebrew: SEFER, plain: 'ספר', rules: ['strong.template'] },
    's.1s': { hebrew: SIFRI, plain: 'ספרי', rules: ['strong.template'] },
    's.3ms': { hebrew: 'סִפְרוֹ', plain: 'ספרו', rules: ['dagesh.soft'] },
    'p.1s': { hebrew: 'סְפָרַי', plain: 'ספריי', rules: ['strong.template'] },
  },
};

beforeEach(async () => {
  Object.assign(saving, { fail: false, calls: 0, gate: null });
  inflect.mockReset().mockImplementation(({ hebrew }) => (hebrew === SEFER ? FORMS : null));
  lookUp.mockReset().mockImplementation((word) => Promise.resolve({ word, matches: [], others: [] }));
  await db.delete();
  await db.open();
});

async function renderNouns(root = 'ספר') {
  const user = userEvent.setup();
  render(<App router="memory" initialPath={`/build?root=${root}`} />);
  await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
  await user.click(await screen.findByRole('tab', { name: 'Nouns' }));
  return user;
}

const formsButton = (hebrew = SEFER) => screen.findByRole('button', { name: `Forms: “book of”, “my book” ${hebrew}` });
const cardOf = (hebrew: string) =>
  Array.from(document.querySelectorAll<HTMLElement>('.noun-item')).find((c) => c.querySelector('.noun-hebrew')?.textContent === hebrew) as HTMLElement;
const words = async () => listWords((await ensureDefaultLearner()).id);

describe('the forms of a built-in noun', () => {
  it('are closed by default, and open in two lists in slot order, without the forms the noun lacks', async () => {
    const user = await renderNouns();
    const button = await formsButton();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('.noun-forms')).toBeNull();
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(button.getAttribute('aria-controls') ?? '')).toContainElement(document.querySelector('.noun-forms'));
    const shown = (name: string) =>
      Array.from(screen.getByRole('list', { name }).querySelectorAll('.noun-form-word')).map((el) => el.textContent);
    expect(shown(`Singular ${SEFER}`)).toEqual([`${SEFER}book of`, `${SIFRI}my book`, 'סִפְרוֹhis book']);
    expect(shown('Plural סְפָרִים')).toEqual(['סְפָרַיWithout niqqud: ספרייmy books']);
    expect(screen.queryByText(/These forms are built by rule/)).toBeNull();
    expect(screen.getByRole('link', { name: 'How these forms work' })).toHaveAttribute('href', '/help#noun-forms');
    await user.click(button);
    expect(document.querySelector('.noun-forms')).toBeNull();
    expect(lookUp).not.toHaveBeenCalled();
  });

  it('asks the engine with the word, its gender and the plural the row knows', async () => {
    await renderNouns();
    await formsButton();
    const plural = buildNouns('ספר').candidates.find((c) => c.singular === SEFER)?.plural;
    expect(inflect).toHaveBeenCalledWith({ hebrew: SEFER, gender: 'masculine', ...(plural ? { plural } : {}) });
  });

  it('leaves out a group with no forms', async () => {
    inflect.mockImplementation(({ hebrew }) => (hebrew === SEFER ? { forms: { 's.1s': { hebrew: SIFRI, plain: 'ספרי', rules: ['strong.template'] } } } : null));
    const user = await renderNouns();
    await user.click(await formsButton());
    expect(screen.getByRole('heading', { level: 4 })).toHaveTextContent(`Singular ${SEFER}`);
  });

  it('close when the root changes', async () => {
    inflect.mockReturnValue(FORMS);
    const user = await renderNouns();
    await user.click(await formsButton());
    await user.clear(screen.getByLabelText('Root'));
    await user.type(screen.getByLabelText('Root'), 'דבר');
    await user.click(screen.getByRole('button', { name: 'Build' }));
    expect(await formsButton('דָּבָר')).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('.noun-forms')).toBeNull();
  });

  it('show why for one form at a time', async () => {
    const user = await renderNouns();
    await user.click(await formsButton());
    const mine = screen.getByRole('button', { name: `Why? ${SIFRI}, my book` });
    const his = screen.getByRole('button', { name: 'Why? סִפְרוֹ, his book' });
    await user.click(mine);
    expect(mine).toHaveAttribute('aria-expanded', 'true');
    expect(document.querySelector('.noun-forms .rule-notes')).toHaveTextContent(RULE_NOTES['strong.template'].title);
    await user.click(his);
    expect(mine).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelectorAll('.noun-forms .rule-notes')).toHaveLength(1);
    expect(document.getElementById(his.getAttribute('aria-controls') ?? '')?.querySelector('.rule-notes')).not.toBeNull();
    await user.click(his);
    expect(document.querySelector('.noun-forms .rule-notes')).toBeNull();
  });
});

describe('which words get forms', () => {
  it('only nouns: no built-in adjective, no unconfirmed word, no noun the engine cannot inflect', async () => {
    inflect.mockImplementation(({ hebrew }) => (hebrew === 'גָּדוֹל' || hebrew === 'גֹּדֶל' ? FORMS : { forms: {} }));
    await renderNouns('גדל');
    await screen.findByRole('list', { name: 'Possible words' });
    expect(cardOf('גָּדוֹל')).toBeTruthy();
    expect(inflect).not.toHaveBeenCalledWith(expect.objectContaining({ hebrew: 'גָּדוֹל' }));
    for (const c of screen.getByRole('list', { name: 'Possible words' }).children) expect(c.querySelector('.forms-button')).toBeNull();
    expect(within(cardOf('גָּדוֹל')).queryByRole('button', { name: /^Forms:/ })).toBeNull();
  });

  const candidate = (kind: 'noun' | 'adjective') => {
    const found = buildNouns('שבר').candidates.find((c) => c.pattern.kind === kind);
    if (!found) throw new Error(`no ${kind}`);
    return found;
  };

  it.each([
    ['a noun', 'noun', 'Noun – ketel pattern, masculine', true],
    ['a noun pattern that Pealim lists as an adjective', 'noun', 'Adjective – ketel pattern', false],
    ['an adjective', 'adjective', 'Adjective – katul pattern', false],
  ] as const)('after a check on Pealim: %s', async (_name, kind, partOfSpeech, eligible) => {
    inflect.mockReturnValue(FORMS);
    const { singular, pattern } = candidate(kind);
    lookUp.mockImplementation((word) =>
      Promise.resolve({ word, matches: [{ hebrew: `${singular} ~ אאא`, transliteration: 'x', root: 'ש - ב - ר', partOfSpeech, meaning: 'break' }], others: [] }),
    );
    const user = await renderNouns('שבר');
    await screen.findByRole('list', { name: 'Possible words' });
    const card = cardOf(singular);
    expect(within(card).queryByRole('button', { name: /^Forms:/ })).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'Check on Pealim' }));
    await within(card).findByText('Found on Pealim');
    if (!eligible) {
      expect(within(card).queryByRole('button', { name: /^Forms:/ })).toBeNull();
      return;
    }
    const sent = lookUp.mock.calls.length;
    await user.click(within(card).getByRole('button', { name: /^Forms:/ }));
    expect(inflect).toHaveBeenLastCalledWith(expect.objectContaining({ hebrew: singular, gender: pattern.gender }));
    expect(within(card).getByText('Pealim confirms the noun. These forms are built by rule.')).toBeTruthy();
    expect(within(card).getByText('my break')).toBeTruthy();
    expect(lookUp).toHaveBeenCalledTimes(sent);
  });
});

describe('a form spelled like the noun itself', () => {
  const learnedIn = (el: Element | null) => within(el as HTMLElement).queryByText(/^Learned/) !== null;
  const nounStatus = () => cardOf(SEFER).querySelector('.word-status');
  const formItem = (english: string) => screen.getByText(english, { selector: '.form-who' }).closest('.noun-form');

  it('"book of" added alone leaves "book" to add, and "book" then becomes learned too', async () => {
    const user = await renderNouns();
    await user.click(await formsButton());
    await user.click(await screen.findByRole('button', { name: `Add ${SEFER}, book of` }));
    await waitFor(() => expect(learnedIn(formItem('book of'))).toBe(true));
    expect(learnedIn(nounStatus())).toBe(false);
    await user.click(within(nounStatus() as HTMLElement).getByRole('button', { name: 'Add to my words' }));
    await waitFor(() => expect(learnedIn(nounStatus())).toBe(true));
    expect((await words()).map((w) => w.english).sort()).toEqual(['book', 'book of']);
  });

  it('"book" added alone leaves "book of" to add', async () => {
    const user = await renderNouns();
    await user.click(await formsButton());
    await user.click(await within(nounStatus() as HTMLElement).findByRole('button', { name: 'Add to my words' }));
    await waitFor(() => expect(learnedIn(nounStatus())).toBe(true));
    expect(learnedIn(formItem('book of'))).toBe(false);
  });
});

describe('the spelling without niqqud', () => {
  const texts = (selector: string) => Array.from(document.querySelectorAll(selector)).map((el) => el.textContent);

  it('stands beside a form only when its letters differ', async () => {
    const user = await renderNouns();
    await user.click(await formsButton());
    expect(texts('.noun-forms .plain-line')).toEqual(['Without niqqud: ספריי']);
    expect(texts('.noun-forms .noun-form-hebrew')).toEqual([SEFER, SIFRI, 'סִפְרוֹ', 'סְפָרַי']);
    expect(cardOf('סִפּוּר').querySelector('.plain-line')).toHaveTextContent('Without niqqud: סיפור');
  });

  it('stands in for the pointed forms when niqqud is hidden', async () => {
    await setSetting('showNiqqud', false);
    const user = await renderNouns();
    await user.click(await formsButton('ספר'));
    await waitFor(() => expect(texts('.noun-forms .noun-form-hebrew')).toEqual(['ספר', 'ספרי', 'ספרו', 'ספריי']));
    expect(texts('.noun-hebrew')).toContain('סיפור');
    expect(document.querySelector('.plain-line')).toBeNull();
  });
});

describe('adding a form', () => {
  const add = { name: `Add ${SIFRI}, my book` };

  it('saves that one word with two review cards, once for a double tap, and shows it as learned with focus on it', async () => {
    const user = await renderNouns();
    await user.click(await formsButton());
    let open: () => void = () => undefined;
    saving.gate = new Promise<void>((resolve) => (open = resolve));
    await user.dblClick(await screen.findByRole('button', add));
    expect(screen.getByRole('button', { name: `Adding… ${SIFRI}, my book` })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add סְפָרַי, my books' })).toBeDisabled();
    await act(async () => open());
    const learned = await screen.findByText('Learned');
    expect(screen.queryByRole('button', add)).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(learned.parentElement));
    expect(await screen.findByText(/^Added/)).toHaveTextContent(`Added ${SIFRI}`);
    expect(saving.calls).toBe(1);
    const all = await words();
    expect(all).toHaveLength(1);
    const { id, learnerId, searchKey, createdAt, updatedAt, ...saved } = all[0] as (typeof all)[number];
    expect([id, learnerId, searchKey, createdAt, updatedAt].every(Boolean)).toBe(true);
    expect(saved).toEqual({ hebrew: SIFRI, english: 'my book', partOfSpeech: 'noun', gender: 'masculine', root: 'ספר', tags: [] });
    expect(await db.reviews.where('wordId').equals(id).count()).toBe(2);
    expect(screen.getByRole('button', { name: 'Add סְפָרַי, my books' })).toBeEnabled();
  });

  it('says that a save failed, and a retry saves one word', async () => {
    saving.fail = true;
    const user = await renderNouns();
    await user.click(await formsButton());
    await user.click(await screen.findByRole('button', add));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not add this word. Try again.');
    expect(await words()).toHaveLength(0);
    saving.fail = false;
    await user.click(screen.getByRole('button', add));
    await screen.findByText('Learned');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await words()).toHaveLength(1);
  });
});
