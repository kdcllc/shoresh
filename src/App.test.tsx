import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';
import { addLearner, db, ensureDefaultLearner, getSetting, setSetting } from './data/db';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

/** Waits until the header shows the default learner "Me". */
async function waitLoaded() {
  await within(screen.getByRole('banner')).findByText('Me', { selector: 'bdi' });
}

function nav() {
  return screen.getByRole('navigation', { name: 'Main' });
}

describe('App', () => {
  it('renders with no outer provider, creates the default learner and shows the words page', async () => {
    render(<App router="memory" />);
    expect(await screen.findByText('No words yet. Add the words you learned today.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Shoresh' })).toBeInTheDocument();
    await waitLoaded();
    expect(await db.learners.count()).toBe(1);
  });

  it('shows the five navigation links and marks the active one with aria-current="page"', async () => {
    render(<App router="memory" initialPath="/review" />);
    const links = within(nav()).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Words', 'Review', 'Roots', 'Stories', 'Settings']);
    expect(within(nav()).getByRole('link', { name: 'Review' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav()).getByRole('link', { name: 'Words' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('heading', { level: 1, name: 'Review' })).toBeInTheDocument();
    await waitLoaded();
  });

  it.each([
    ['/review', 'Review'],
    ['/roots', 'Roots'],
    ['/roots/כתב', 'Root'],
    ['/stories', 'Stories'],
    ['/settings', 'Settings'],
    ['/words/new', 'Add word'],
    ['/nowhere', 'Page not found'],
  ])('routes %s to the "%s" page', async (path, heading) => {
    render(<App router="memory" initialPath={path} />);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    await waitLoaded();
  });

  it('navigates between pages through the nav and moves aria-current', async () => {
    const user = userEvent.setup();
    render(<App router="memory" />);
    await screen.findByText('No words yet. Add the words you learned today.');
    expect(within(nav()).getByRole('link', { name: 'Words' })).toHaveAttribute('aria-current', 'page');

    await user.click(within(nav()).getByRole('link', { name: 'Stories' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Stories' })).toBeInTheDocument();
    expect(within(nav()).getByRole('link', { name: 'Stories' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav()).getByRole('link', { name: 'Words' })).not.toHaveAttribute('aria-current');
  });

  it('marks Words active on word pages', async () => {
    render(<App router="memory" initialPath="/words/new" />);
    await waitLoaded();
    expect(within(nav()).getByRole('link', { name: 'Words' })).toHaveAttribute('aria-current', 'page');
  });

  it('remembers the active learner in settings key activeLearnerId', async () => {
    const user = userEvent.setup();
    await ensureDefaultLearner();
    // A later createdAt keeps "Me" the default (first) learner.
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    render(<App router="memory" />);
    await screen.findByText('No words yet. Add the words you learned today.');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Switch learner' }), dana.id);
    expect(await within(screen.getByRole('banner')).findByText('Dana', { selector: 'bdi' })).toBeInTheDocument();
    await expect.poll(() => getSetting('activeLearnerId', null)).toBe(dana.id);
  });

  it('restores the active learner from settings key activeLearnerId on start-up', async () => {
    await ensureDefaultLearner();
    // A later createdAt keeps "Me" the default (first) learner.
    await new Promise((r) => setTimeout(r, 5));
    const dana = await addLearner('Dana');
    await setSetting('activeLearnerId', dana.id);
    // Precondition: the stored id is Dana's, not the default learner's.
    expect(await getSetting('activeLearnerId', null)).toBe(dana.id);
    render(<App router="memory" />);
    expect(await within(screen.getByRole('banner')).findByText('Dana', { selector: 'bdi' })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).queryByText('Me', { selector: 'bdi' })).not.toBeInTheDocument();
  });
});
