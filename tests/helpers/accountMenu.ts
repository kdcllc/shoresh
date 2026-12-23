// Opens the header's account panel (the learner pill), where "Switch learner" lives.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';

/** The learner pill; its accessible name is the learner's name and a fixed hidden text. */
export function learnerPill(): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('button', { name: /, account and learner$/ });
}

/** Opens the panel, unless it is open already, and gives back its "Switch learner" select. */
export async function openAccountMenu(user: UserEvent = userEvent.setup()): Promise<HTMLElement> {
  const pill = learnerPill();
  await waitFor(() => expect(pill).toBeEnabled());
  if (pill.getAttribute('aria-expanded') !== 'true') await user.click(pill);
  return screen.findByRole('combobox', { name: 'Switch learner' });
}
