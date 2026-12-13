// Theme choice: Light, Dark or the device setting. A device preference kept in localStorage
// (not per learner, not in the export file). Colours mirror --bg in src/styles.css.

export type ThemeChoice = 'system' | 'light' | 'dark';

export const THEME_KEY = 'shoresh-theme';

/** The page background of each theme; used for the browser's `theme-color` metas. */
const LIGHT_BG = '#f5eee1';
const DARK_BG = '#1b1713';

function isChoice(value: unknown): value is ThemeChoice {
  return value === 'system' || value === 'light' || value === 'dark';
}

/** The stored choice; `system` when missing, unknown or when storage is unavailable. Never throws. */
export function getThemeChoice(): ThemeChoice {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return isChoice(value) ? value : 'system';
  } catch {
    return 'system';
  }
}

function isDarkMedia(media: string | null): boolean {
  return media !== null && /prefers-color-scheme\s*:\s*dark/i.test(media);
}

/** Sets or removes `<html data-theme>` and updates every `theme-color` meta. */
export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);

  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  metas.forEach((meta) => {
    if (choice === 'light') meta.content = LIGHT_BG;
    else if (choice === 'dark') meta.content = DARK_BG;
    else meta.content = isDarkMedia(meta.getAttribute('media')) ? DARK_BG : LIGHT_BG;
  });
}

/** Stores the choice (removing the key for `system`), then applies it. Storage failures are ignored. */
export function setThemeChoice(choice: ThemeChoice): void {
  try {
    if (choice === 'system') window.localStorage.removeItem(THEME_KEY);
    else window.localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Private mode or blocked storage: the choice still applies for this visit.
  }
  applyTheme(choice);
}
