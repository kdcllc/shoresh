import { render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, setSetting } from '../data/db';
import { AppStateProvider, useAppState } from '../state/AppState';
import { HebrewText } from './HebrewText';

// Original test sentence: "The boy writes a letter."
const SENTENCE = 'הַיֶּלֶד כּוֹתֵב מִכְתָּב';
const KOTEV = 'כּוֹתֵב';
const MIKHTAV = 'מִכְתָּב';
const SHALOM = 'שָׁלוֹם';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

/** Shows the active learner's name once the provider has loaded. */
function LoadedProbe() {
  const { learner } = useAppState();
  return <p data-testid="probe">{learner?.name ?? ''}</p>;
}

/** Renders inside the provider with niqqud hidden and waits until the setting has loaded. */
async function renderNiqqudOff(ui: ReactElement, strippedText: string) {
  await setSetting('showNiqqud', false);
  const result = render(<AppStateProvider>{ui}</AppStateProvider>);
  await waitFor(() => expect(result.container.querySelector('[lang="he"]')?.textContent).toBe(strippedText));
  return result;
}

describe('HebrewText', () => {
  it('renders one span with lang="he", dir="rtl" and class "he", keeping niqqud by default', () => {
    const { container } = render(<HebrewText text={SHALOM} />);
    const el = container.querySelector('[lang="he"]');
    expect(el).not.toBeNull();
    expect(el?.tagName).toBe('SPAN');
    expect(el).toHaveAttribute('dir', 'rtl');
    expect(el).toHaveClass('he');
    expect(el?.textContent).toBe(SHALOM);
  });

  it('renders the element given by `as` and appends className', () => {
    render(<HebrewText as="h1" text={SHALOM} className="title" />);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveAttribute('lang', 'he');
    expect(heading).toHaveAttribute('dir', 'rtl');
    expect(heading).toHaveClass('he', 'title');
  });

  it('shows niqqud when the app setting is on', async () => {
    await setSetting('showNiqqud', true);
    const { container } = render(
      <AppStateProvider>
        <HebrewText text={SHALOM} />
        <LoadedProbe />
      </AppStateProvider>,
    );
    // Wait for the provider to load its settings, then the text still has its niqqud.
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('Me'));
    expect(container.querySelector('[lang="he"]')?.textContent).toBe(SHALOM);
  });

  it('strips niqqud when the app setting showNiqqud is false', async () => {
    const { container } = await renderNiqqudOff(<HebrewText text={SHALOM} />, 'שלום');
    const el = container.querySelector('[lang="he"]');
    expect(el).toHaveAttribute('dir', 'rtl');
    expect(el).toHaveClass('he');
  });

  it('wraps every occurrence of each mark in <mark> inside the one RTL element (niqqud on)', () => {
    const { container } = render(<HebrewText text={`${SENTENCE} ${MIKHTAV}`} marks={[KOTEV, MIKHTAV]} />);
    const rtl = container.querySelectorAll('[dir="rtl"]');
    expect(rtl).toHaveLength(1);
    const marks = Array.from(rtl[0]!.querySelectorAll('mark')).map((m) => m.textContent);
    expect(marks).toEqual([KOTEV, MIKHTAV, MIKHTAV]);
    expect(rtl[0]!.textContent).toBe(`${SENTENCE} ${MIKHTAV}`);
    // No mark creates its own lang/dir element.
    expect(container.querySelectorAll('[lang="he"]')).toHaveLength(1);
  });

  it('strips niqqud from text and marks before matching when niqqud is hidden', async () => {
    const { container } = await renderNiqqudOff(
      <HebrewText text={SENTENCE} marks={[KOTEV, MIKHTAV]} />,
      'הילד כותב מכתב',
    );
    const rtl = container.querySelectorAll('[dir="rtl"]');
    expect(rtl).toHaveLength(1);
    expect(Array.from(rtl[0]!.querySelectorAll('mark')).map((m) => m.textContent)).toEqual(['כותב', 'מכתב']);
  });

  it('matches longest marks first and skips overlapping occurrences', () => {
    const { container } = render(<HebrewText text="מכתב כתב" marks={['כתב', 'מכתב']} />);
    const marks = Array.from(container.querySelectorAll('mark')).map((m) => m.textContent);
    expect(marks).toEqual(['מכתב', 'כתב']);
    expect(container.querySelector('[lang="he"]')?.textContent).toBe('מכתב כתב');
  });

  it('renders no <mark> without marks or when no mark occurs', () => {
    const { container } = render(<HebrewText text={SENTENCE} marks={['שָׁלוֹם', '']} />);
    expect(container.querySelectorAll('mark')).toHaveLength(0);
    expect(container.querySelector('[lang="he"]')?.textContent).toBe(SENTENCE);
  });
});
