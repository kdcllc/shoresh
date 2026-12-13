import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_KEY, applyTheme, getThemeChoice, setThemeChoice } from './theme';

const LIGHT = '#f5eee1';
const DARK = '#1b1713';

function addMeta(media?: string): HTMLMetaElement {
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = '#000000';
  if (media) meta.setAttribute('media', media);
  document.head.appendChild(meta);
  return meta;
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  vi.restoreAllMocks();
  document.head.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
});

describe('getThemeChoice', () => {
  it('defaults to system', () => {
    expect(getThemeChoice()).toBe('system');
  });

  it.each(['light', 'dark'] as const)('round-trips %s', (choice) => {
    setThemeChoice(choice);
    expect(window.localStorage.getItem(THEME_KEY)).toBe(choice);
    expect(getThemeChoice()).toBe(choice);
  });

  it('round-trips system and removes the key', () => {
    setThemeChoice('dark');
    setThemeChoice('system');
    expect(window.localStorage.getItem(THEME_KEY)).toBeNull();
    expect(getThemeChoice()).toBe('system');
  });

  it('reads an unknown stored value as system', () => {
    window.localStorage.setItem(THEME_KEY, 'sepia');
    expect(getThemeChoice()).toBe('system');
  });

  it('reads as system when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(getThemeChoice()).toBe('system');
  });

  it('never throws when writing fails, and still applies', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(() => setThemeChoice('dark')).not.toThrow();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(() => setThemeChoice('system')).not.toThrow();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});

describe('applyTheme', () => {
  it('sets and removes data-theme', () => {
    applyTheme('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    applyTheme('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    applyTheme('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('updates both theme-color metas and restores them by media for system', () => {
    const light = addMeta('(prefers-color-scheme: light)');
    const dark = addMeta('(prefers-color-scheme: dark)');

    applyTheme('dark');
    expect([light.content, dark.content]).toEqual([DARK, DARK]);

    applyTheme('light');
    expect([light.content, dark.content]).toEqual([LIGHT, LIGHT]);

    applyTheme('system');
    expect([light.content, dark.content]).toEqual([LIGHT, DARK]);
  });

  it('gives a meta without media the light value for system', () => {
    const meta = addMeta();
    applyTheme('dark');
    applyTheme('system');
    expect(meta.content).toBe(LIGHT);
  });

  it('does nothing more when there is no theme-color meta', () => {
    expect(() => applyTheme('dark')).not.toThrow();
  });
});
