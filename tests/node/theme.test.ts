import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, '../../src/styles.css'), 'utf8');

type Tokens = Record<string, string>;

/** The text between the braces of the first block whose selector is `selector`. */
function blockBody(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no block for ${selector}`);
  const end = css.indexOf('\n}', start);
  return css.slice(start + selector.length + 2, end);
}

/** Every declaration (any property: custom properties with digits, `color-scheme`, ...) of the block. */
function declarations(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of blockBody(selector).matchAll(/^\s*(-{0,2}[a-z][a-z0-9-]*):\s*([^;]+);/gm)) {
    out[m[1]!] = m[2]!.trim().toLowerCase();
  }
  return out;
}

/** Only the hex colour tokens of a block. */
function block(selector: string): Tokens {
  const out: Tokens = {};
  for (const [name, value] of Object.entries(declarations(selector))) {
    if (/^#[0-9a-f]{6}$/.test(value)) out[name] = value;
  }
  return out;
}

const light = block(':root');
const darkSystem = block(":root:not([data-theme='light'])");
const darkExplicit = block(":root[data-theme='dark']");

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** [foreground token, background token, minimum ratio] */
const PAIRS: ReadonlyArray<readonly [string, string, number]> = [
  ...['--text', '--muted', '--accent', '--danger'].flatMap((fg) =>
    ['--bg', '--surface', '--sunken'].map((bg) => [fg, bg, 4.5] as const),
  ),
  ['--accent', '--accent-soft', 4.5],
  ['--text', '--accent-soft', 4.5],
  ['--danger', '--danger-soft', 4.5],
  ['--on-accent', '--accent', 4.5],
  ['--on-danger', '--danger', 4.5],
  ['--text', '--mark', 4.5],
  ['--control', '--bg', 3],
  ['--control', '--surface', 3],
  ['--focus', '--bg', 3],
  ['--focus', '--surface', 3],
];

describe.each([
  ['light', light],
  ['dark (system)', darkSystem],
  ['dark (explicit)', darkExplicit],
] as const)('%s theme contrast', (_name, tokens) => {
  it('defines every colour token', () => {
    for (const [fg, bg] of PAIRS) {
      expect(tokens[fg], fg).toBeDefined();
      expect(tokens[bg], bg).toBeDefined();
    }
  });

  it.each(PAIRS)('%s on %s is at least %s:1', (fg, bg, min) => {
    expect(contrast(tokens[fg]!, tokens[bg]!)).toBeGreaterThanOrEqual(min);
  });
});

describe('dark blocks', () => {
  it('define identical values for every declaration, including color-scheme and --shadow', () => {
    const system = declarations(":root:not([data-theme='light'])");
    const explicit = declarations(":root[data-theme='dark']");
    expect(Object.keys(system).length).toBeGreaterThanOrEqual(17);
    expect(system).toEqual(explicit);
    expect(system['--shadow']).toBeDefined();
  });

  it('are read in full: one entry per declaration line, none skipped by the property-name pattern', () => {
    for (const selector of [":root:not([data-theme='light'])", ":root[data-theme='dark']"]) {
      const lines = blockBody(selector).split('\n').filter((l) => l.includes(':'));
      expect(Object.keys(declarations(selector)).length, selector).toBe(lines.length);
    }
  });

  it('set color-scheme: dark in both dark blocks and light in :root', () => {
    expect(declarations(":root:not([data-theme='light'])")['color-scheme']).toBe('dark');
    expect(declarations(":root[data-theme='dark']")['color-scheme']).toBe('dark');
    expect(declarations(':root')['color-scheme']).toBe('light');
  });

  it('differ from the light block', () => {
    expect(darkSystem['--bg']).not.toBe(light['--bg']);
  });
});
