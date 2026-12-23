// The guide page: six steps, each with an example and a link to its screen, Hebrew through
// HebrewText, and remembered on the device once seen.

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { App } from '../../App';
import { db } from '../../data/db';
import { formOf } from '../help/helpContent';
import { AppStateProvider } from '../../state/AppState';
import { setBusy } from '../../state/busy';
import { GuideAutoOpen } from './GuidePage';
import { OwnerView } from './OwnerView';
import { UsageRecording } from './UsageRecording';
import { WelcomeDetails } from './Welcome';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterEach(() => {
  cleanup();
});

async function renderGuide() {
  const user = userEvent.setup();
  render(<App router="memory" initialPath="/guide" />);
  await within(screen.getByRole('banner')).findByText(/^[^…]+$/, { selector: 'bdi' });
  await screen.findByRole('heading', { level: 1, name: 'Guide' });
  return user;
}

/** The six steps (the navigation bar has list items too). */
function stepItems(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.guide-steps > li'));
}

describe('the Guide page', () => {
  it('has six steps, each with a link to its screen', async () => {
    await renderGuide();
    expect(document.title).toBe('Guide · Shoresh');
    const steps = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(steps).toEqual(['Add or look up words', 'Review', 'Roots', 'Build words', 'Stories', 'Install the app and use it offline']);
    const items = stepItems();
    expect(items).toHaveLength(6);
    const hrefs = items.map((li) => within(li).getAllByRole('link').map((a) => a.getAttribute('href')));
    expect(hrefs).toEqual([['/words/new', '/words/import'], ['/review'], ['/roots'], ['/build', '/help#build-a-word'], ['/stories'], ['/']]);
  });

  it('shows a built verb in the Build words example and names both ways to see a reason', async () => {
    await renderGuide();
    const step = stepItems()[3] as HTMLElement;
    const example = step.querySelector('.guide-example') as HTMLElement;
    expect(example.textContent).toContain(formOf('כתב', 'paal', 'past3ms'));
    expect(example.textContent).toContain('he wrote');
    expect(step).toHaveTextContent('Tap a verb form');
    expect(step).toHaveTextContent('"Why this form?" on a noun');
  });

  it('shows both ways to add words and Add word in the first step', async () => {
    await renderGuide();
    const first = stepItems()[0] as HTMLElement;
    expect(first).toHaveTextContent('Look up words');
    expect(first).toHaveTextContent('Paste or file');
    expect(within(first).getByRole('link', { name: 'Add word' })).toBeInTheDocument();
  });

  it('puts every Hebrew example in lang="he" dir="rtl"', async () => {
    await renderGuide();
    const walker = document.createTreeWalker(document.querySelector('.guide-page') as Element, NodeFilter.SHOW_TEXT);
    let found = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!/[֐-׿]/.test(node.textContent ?? '')) continue;
      found += 1;
      expect(node.parentElement?.closest('[lang="he"][dir="rtl"]')).not.toBeNull();
    }
    expect(found).toBeGreaterThanOrEqual(4);
  });

  it('remembers on the device that it was seen', async () => {
    await renderGuide();
    await waitFor(async () => expect((await db.settings.get('guideSeen'))?.value).toBe(true));
  });

  it('follows a step link to its screen', async () => {
    const user = await renderGuide();
    await user.click(screen.getByRole('link', { name: 'Browse roots' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Roots' })).toBeInTheDocument();
  });

  it('does not open by itself in the app without accounts', async () => {
    render(<App router="memory" />);
    await within(screen.getByRole('banner')).findByText(/^[^…]+$/, { selector: 'bdi' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Words' })).toBeInTheDocument();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    expect(screen.queryByRole('heading', { level: 1, name: 'Guide' })).not.toBeInTheDocument();
  });
});

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

describe('the guide waits for a busy screen', () => {
  afterEach(() => setBusy('test-screen', false));

  it('does not open over a review or an unsaved form, and opens once that screen is left', async () => {
    setBusy('test-screen', true);
    render(
      <AppStateProvider>
        <MemoryRouter initialEntries={['/']}>
          <GuideAutoOpen fresh />
          <Where />
        </MemoryRouter>
      </AppStateProvider>,
    );
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    expect(screen.getByTestId('where')).toHaveTextContent('/');
    expect(screen.getByTestId('where')).not.toHaveTextContent('/guide');
    expect(await db.settings.get('guideSeen')).toBeUndefined();

    act(() => setBusy('test-screen', false));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/guide'));
    expect((await db.settings.get('guideSeen'))?.value).toBe(true);
  });
});

describe('the usage recording text', () => {
  it('says what Clarity records, that text is hidden, that addresses are not, and links the statement in a new tab', () => {
    render(<UsageRecording />);
    expect(screen.getByText(/uses Microsoft Clarity to see how it is used/)).toBeInTheDocument();
    expect(screen.getByText(/the pages that are opened, taps, pointer movement and scrolling, and details of your browser and device/)).toBeInTheDocument();
    expect(screen.getByText(/can set cookies/)).toBeInTheDocument();
    expect(screen.getByText(/addresses of pages and of tapped links are not hidden/)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Microsoft privacy statement/ });
    expect(link).toHaveAttribute('href', 'https://privacy.microsoft.com/privacystatement');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });
});

const OWNER_TEXT =
  'The person who runs Shoresh can see your email address, when you joined, the last day you used Shoresh, when your last change synced, how many sign-ins are active, and how many learners, words, reviews and stories you have. The admin page does not show the words or stories themselves.';

describe('what the owner can see', () => {
  it('is one text that names each thing the owner sees and what the admin page leaves out', () => {
    render(<OwnerView />);
    expect(screen.getByText(OWNER_TEXT)).toBeInTheDocument();
  });

  it('shows on the welcome page under "What we keep", which also says the last day of use is kept', () => {
    render(<WelcomeDetails />);
    const kept = screen.getByRole('region', { name: 'What we keep' });
    expect(within(kept).getByText(OWNER_TEXT)).toBeInTheDocument();
    expect(kept).toHaveTextContent('We also keep the day you joined and the last day you used Shoresh.');
  });
});
