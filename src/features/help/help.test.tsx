// The Help page: every lesson, the two full lists, lesson addresses that focus a heading,
// links to and from the builder, and a check that each Hebrew word shown comes from the seed
// list, the engine, or a named exception.

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Children, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../App';
import { db } from '../../data/db';
import { conjugate } from '../../domain/morphology/conjugate';
import { inflectNoun } from '../../domain/morphology/nounForms';
import { buildNouns, NOUN_PATTERNS } from '../../domain/morphology/nouns';
import { RULE_NOTES } from '../../domain/morphology/ruleNotes';
import { FORM_SLOTS } from '../../domain/morphology/types';
import type { FormSlot } from '../../domain/morphology/types';
import { BINYANIM, formatRoot } from '../../domain/roots';
import type { Binyan } from '../../domain/types';
import { plainNounSpelling } from '../../domain/morphology/plainSpelling';
import { allSeedWords } from '../../domain/seed';
import indexHtml from '../../../index.html?raw';
import { formOf, HELP_LESSONS, HELP_REFERENCE, MAX_PART_WORDS, NOUN_FORM_EXAMPLES, PLAIN_EXAMPLE, RELIABILITY_TEXT } from './helpContent';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterEach(() => {
  cleanup();
});

/** Renders the app and waits until it has loaded the learner, so no read is left running when the test ends. */
async function renderApp(path: string) {
  render(<App router="memory" initialPath={path} />);
  await within(screen.getByRole('banner')).findByText(/^[^…]+$/, { selector: 'bdi' });
}

async function renderHelp(path = '/help') {
  const user = userEvent.setup();
  await renderApp(path);
  await screen.findByRole('heading', { level: 1, name: 'Help' });
  return user;
}

const page = () => document.querySelector('.help-page') as HTMLElement;

describe('the Help page content', () => {
  it('shows every lesson heading in order, 21 patterns and every rule note', async () => {
    await renderHelp();
    expect(document.title).toBe('Help · Shoresh');
    const headings = within(page()).getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.slice(0, HELP_LESSONS.length)).toEqual(HELP_LESSONS.map((l) => l.title));
    expect(headings.slice(0, 14)).toEqual([
      'What a root is',
      'What a binyan is',
      'The seven binyanim',
      'Build a word, step by step',
      'Present tense',
      'Past tense',
      'Future tense and commands',
      'Weak roots',
      'Noun patterns',
      '“Book of” and “my book”',
      'What the labels mean',
      'Spelling without niqqud',
      'Typing Hebrew',
      'All noun patterns',
    ]);
    expect(headings[HELP_LESSONS.length - 1]).toBe('Typing Hebrew');
    expect(within(page()).getByRole('list', { name: 'Noun patterns' }).children).toHaveLength(NOUN_PATTERNS.length);
    expect(NOUN_PATTERNS).toHaveLength(21);
    expect(within(page()).getByRole('list', { name: 'Rule notes' }).children).toHaveLength(Object.keys(RULE_NOTES).length);
    expect(within(page()).getAllByRole('heading', { level: 3 }).length).toBeGreaterThanOrEqual(BINYANIM.length);
  });

  it('says a possible word is built by rule or taken from a short list of irregular verbs', async () => {
    await renderHelp();
    const line = within(page()).getByText('Possible word, not confirmed').closest('li');
    expect(line?.textContent).toBe(
      'Possible word, not confirmed: built by rule, or taken from a short list of irregular verbs. It has not been checked, or Pealim did not show it.',
    );
  });

  it('keeps each part to 80 words and avoids words a beginner does not know', async () => {
    await renderHelp();
    const parts = Array.from(page().querySelectorAll<HTMLElement>('.help-part'));
    expect(parts.length).toBeGreaterThanOrEqual(HELP_LESSONS.flatMap((l) => l.parts).length);
    for (const part of parts) {
      const words = (part.textContent ?? '').trim().split(/\s+/).length;
      expect(words, part.textContent ?? '').toBeLessThanOrEqual(MAX_PART_WORDS);
    }
    const text = (page().textContent ?? '').toLowerCase();
    for (const banned of ['guttural', 'polel', 'hataf', 'stative', 'paradigm', 'template', ' fact']) {
      expect(text.includes(banned), banned).toBe(false);
    }
    expect(text).toContain('tendency');
    expect(text).toContain('the rules do not cover every verb');
  });

  it('links to the builder, from the builder and the guide, and adds nothing to the navigation bar', async () => {
    await renderHelp();
    const hrefs = within(page()).getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(`/build?root=${encodeURIComponent('כתב')}`);
    expect(hrefs).toContain(`/build?root=${encodeURIComponent('כתב')}&binyan=paal`);
    expect(screen.getByRole('link', { name: 'Try it on Build words' }).getAttribute('href')).toBe(
      `/build?root=${encodeURIComponent('כתב')}&binyan=paal`,
    );
    for (const lesson of HELP_LESSONS) expect(hrefs).toContain(`/help#${lesson.id}`);
    const nav = document.querySelector('nav.main-nav, .main-nav') as HTMLElement;
    expect(within(nav).queryByRole('link', { name: /help/i })).toBeNull();
    cleanup();

    await renderApp('/build');
    await screen.findByRole('heading', { level: 1, name: 'Build words' });
    expect(screen.getByRole('link', { name: 'How this works' }).getAttribute('href')).toBe('/help');
    cleanup();

    await renderApp('/guide');
    await screen.findByRole('heading', { level: 1, name: 'Guide' });
    expect(within(document.querySelector('.guide-page') as HTMLElement).getByRole('link', { name: 'Help' }).getAttribute('href')).toBe('/help');
  });
});

describe('lesson ids', () => {
  it('are unique and never equal an id in index.html', () => {
    const ids = [
      ...HELP_LESSONS.map((l) => l.id),
      ...HELP_LESSONS.flatMap((l) => l.parts.map((p) => p.id)),
      ...HELP_REFERENCE.map((r) => r.id),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    const taken = Array.from(indexHtml.matchAll(/\bid="([^"]+)"/g)).map((m) => m[1]);
    expect(taken).toContain('root');
    for (const id of ids) expect(taken, id).not.toContain(id);
  });
});

describe('lesson addresses', () => {
  it('focuses the heading of the lesson in the address', async () => {
    await renderHelp('/help#weak-roots');
    const heading = screen.getByRole('heading', { level: 2, name: 'Weak roots' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(heading.getAttribute('tabindex')).toBe('-1');
  });

  it('focuses the heading of a verb pattern and keeps it out of the contents', async () => {
    await renderHelp('/help#binyan-hitpael');
    const heading = document.getElementById('binyan-hitpael') as HTMLElement;
    expect(heading.tagName).toBe('H3');
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(heading.getAttribute('tabindex')).toBe('-1');
    for (const b of BINYANIM) expect(document.getElementById(`binyan-${b.id}`), b.id).not.toBeNull();
    const contents = within(screen.getByRole('navigation', { name: 'Contents' })).getAllByRole('link');
    expect(contents.some((a) => (a.getAttribute('href') ?? '').includes('#binyan-'))).toBe(false);
  });

  it('works again on a second tap of the same contents link', async () => {
    const user = await renderHelp();
    const link = within(screen.getByRole('navigation', { name: 'Contents' })).getByRole('link', { name: 'Weak roots' });
    await user.click(link);
    const heading = screen.getByRole('heading', { level: 2, name: 'Weak roots' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    heading.blur();
    expect(document.activeElement).not.toBe(heading);
    await user.click(link);
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });
});

/** The Hebrew letters of a text, split into words at spaces and maqaf. */
const tokens = (text: string): string[] => text.split(/[\s־]+/).flatMap((t) => t.match(/[֐-׿]+/g) ?? []);
const isSingleLetter = (t: string) => Array.from(t.replace(/[֑-ׇ]/g, '')).length === 1;

/** Every Hebrew word the lessons may show, and where each kind comes from. */
function allowedHebrew(): Set<string> {
  const allowed = new Set<string>();
  // The seed list.
  const roots = new Set<string>(['כנס', 'ספר', 'רגש', 'לבש', 'דבר']);
  for (const { root, word } of allSeedWords()) {
    roots.add(root);
    tokens(word.hebrew).forEach((t) => allowed.add(t));
  }
  // The engine: every form of every root above, and every noun it builds.
  for (const root of roots) {
    for (const b of BINYANIM) {
      const r = conjugate(root, b.id);
      if (!r.ok) continue;
      for (const slot of FORM_SLOTS) tokens(r.conjugation.forms[slot]?.hebrew ?? '').forEach((t) => allowed.add(t));
    }
    for (const c of buildNouns(root).candidates) tokens(`${c.singular} ${c.plural ?? ''}`).forEach((t) => allowed.add(t));
  }
  // The exceptions, by name: roots, binyan names, pattern names and meanings, and the notes.
  for (const root of roots) allowed.add(root);
  for (const b of BINYANIM) tokens(b.hebrew).forEach((t) => allowed.add(t));
  for (const p of NOUN_PATTERNS) tokens(`${p.hebrewName} ${p.meaning}`).forEach((t) => allowed.add(t));
  for (const n of Object.values(RULE_NOTES)) tokens(`${n.title} ${n.text} ${n.example}`).forEach((t) => allowed.add(t));
  for (const w of Object.values(NOUN_FORM_EXAMPLES)) tokens(w).forEach((t) => allowed.add(t));
  allowed.add(plainNounSpelling(PLAIN_EXAMPLE));
  return allowed;
}

/** The Hebrew words the page shows that no source accounts for. */
export function unknownHebrew(root: HTMLElement, allowed: Set<string>): string[] {
  const shown = Array.from(root.querySelectorAll('[lang="he"]')).flatMap((el) => tokens(el.textContent ?? ''));
  return shown.filter((t) => !isSingleLetter(t) && !allowed.has(t));
}

describe('the Hebrew in the lessons', () => {
  it('is all from the seed list, the engine or a named exception, and the lessons show some', async () => {
    await renderHelp();
    const shown = Array.from(page().querySelectorAll('[lang="he"]'));
    expect(shown.length).toBeGreaterThan(30);
    expect(unknownHebrew(page(), allowedHebrew())).toEqual([]);
    // Every Hebrew letter on the page is inside a lang="he" element.
    const outside = Array.from(page().querySelectorAll('*'))
      .filter((el) => !el.closest('[lang="he"]'))
      .flatMap((el) => Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent ?? ''))
      .filter((t) => /[֐-׿]/.test(t));
    expect(outside).toEqual([]);
  });

  it('flags a made-up word', async () => {
    await renderHelp();
    const stray = document.createElement('span');
    stray.lang = 'he';
    stray.textContent = 'בְּלַבְלַבְּ';
    page().append(stray);
    expect(unknownHebrew(page(), allowedHebrew())).toEqual(['בְּלַבְלַבְּ']);
    expect(formatRoot('כתב')).toContain('כ');
  });
});

/** Every form a lesson asks the engine for, found by walking the lesson data. */
function requestedForms(node: ReactNode, out: Array<{ root: string; binyan: Binyan; slot: FormSlot; who: string }> = []) {
  Children.forEach(node, (child) => {
    if (!isValidElement(child)) return;
    const props = child.props as { root?: string; binyan?: Binyan; items?: Array<[FormSlot, string]>; children?: ReactNode };
    if (props.root && props.binyan && props.items) {
      for (const [slot, who] of props.items) out.push({ root: props.root, binyan: props.binyan, slot, who });
    }
    requestedForms(props.children, out);
  });
  return out;
}

describe('the lists and examples', () => {
  it('shows every noun pattern with its notation, Hebrew name, meaning and reliability', async () => {
    await renderHelp();
    const rows = within(page()).getByRole('list', { name: 'Noun patterns' }).children;
    NOUN_PATTERNS.forEach((p, i) => {
      const text = rows[i]?.textContent ?? '';
      expect(text, p.id).toContain(p.notation);
      expect(text, p.id).toContain(p.hebrewName);
      expect(text, p.id).toContain(p.meaning);
      expect(text, p.id).toContain(RELIABILITY_TEXT[p.reliability]);
    });
  });

  it('shows every rule note with its title, example and text', async () => {
    await renderHelp();
    const rows = within(page()).getByRole('list', { name: 'Rule notes' }).children;
    Object.values(RULE_NOTES).forEach((n, i) => {
      const text = rows[i]?.textContent ?? '';
      expect(text).toContain(n.title);
      expect(text).toContain(n.example);
      expect(text).toContain(n.text);
    });
  });

  it('shows every form a lesson asks for, and none of them is empty', async () => {
    await renderHelp();
    const asked = HELP_LESSONS.flatMap((l) => l.parts).flatMap((p) => requestedForms(p.body));
    expect(asked.length).toBeGreaterThan(30);
    const shown = Array.from(page().querySelectorAll('.help-forms li')).map((li) => li.textContent ?? '');
    expect(shown).toHaveLength(asked.length);
    for (const el of page().querySelectorAll('.help-part [lang="he"]')) expect(el.textContent, el.parentElement?.textContent ?? '').not.toBe('');
    for (const { root, binyan, slot, who } of asked) {
      const hebrew = formOf(root, binyan, slot);
      expect(hebrew, `${root} ${binyan} ${slot}`).not.toBe('');
      expect(shown.some((t) => t.includes(who) && t.includes(hebrew)), `${who} ${hebrew}`).toBe(true);
    }
  });

  it('walks through building words from a root in seven parts and explains the keyboard', async () => {
    await renderHelp();
    const lesson = within(page()).getByRole('heading', { level: 2, name: 'Build a word, step by step' }).closest('section') as HTMLElement;
    const titles = within(lesson).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(titles).toHaveLength(7);
    expect(titles[1]).toContain('binyan');
    const built: Array<[string, string]> = [
      ['he wrote', formOf('כתב', 'paal', 'past3ms')],
      ['I wrote', formOf('כתב', 'paal', 'past1s')],
      ['he will write', formOf('כתב', 'paal', 'future3ms')],
      ['he dictated', formOf('כתב', 'hifil', 'past3ms')],
      ['he corresponded', formOf('כתב', 'hitpael', 'past3ms')],
      ['a letter that you mail', buildNouns('כתב').candidates.find((c) => c.pattern.id === 'miccac')?.singular ?? ''],
    ];
    const lines = Array.from(lesson.querySelectorAll('.help-forms li, .help-example')).map((el) => el.textContent ?? '');
    for (const [label, hebrew] of built) {
      expect(hebrew, label).not.toBe('');
      expect(lines.some((t) => t.includes(label) && t.includes(hebrew)), label).toBe(true);
    }
    const keyboard = within(page()).getByRole('heading', { level: 2, name: 'Typing Hebrew' }).closest('section') as HTMLElement;
    expect(keyboard.textContent).toContain('standard Israeli order');
    expect(keyboard.textContent).toContain('Backspace removes one sign at a time');
    expect(keyboard.textContent).toContain('They add only the dot, not the letter. Type ש first');
  });

  it('points every contents link at a heading on the page', async () => {
    await renderHelp();
    const links = within(screen.getByRole('navigation', { name: 'Contents' })).getAllByRole('link');
    expect(links).toHaveLength(HELP_LESSONS.length + HELP_REFERENCE.length);
    for (const a of links) {
      const id = (a.getAttribute('href') ?? '').split('#')[1] ?? '';
      expect(document.getElementById(id), id).not.toBeNull();
    }
  });

  it('gives the Settings guide card a link to Help', async () => {
    await renderApp('/settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(screen.getAllByRole('link').some((a) => a.getAttribute('href') === '/help')).toBe(true);
  });

  it('does not crash on an address with a stray percent sign', async () => {
    await renderHelp('/help#100%');
    expect(screen.getByRole('heading', { level: 1, name: 'Help' })).toBeTruthy();
  });
});

describe('the lesson on noun forms', () => {
  it('shows the forms the engine builds', () => {
    const w = NOUN_FORM_EXAMPLES;
    const book = inflectNoun({ hebrew: w.book, gender: 'masculine', plural: w.books });
    expect(book?.forms['s.1s']?.hebrew).toBe(w.myBook);
    expect(book?.forms['p.construct']?.hebrew).toBe(w.booksOf);
    expect(w.pupilsBooks.startsWith(`${w.booksOf} `)).toBe(true);
    expect(inflectNoun({ hebrew: w.thing, gender: 'masculine' })?.forms['s.construct']?.hebrew).toBe(w.thingOf);
  });
});
