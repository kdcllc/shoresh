// Styling and source rules kept by reading the sources (src/**/*.css, *.ts, *.tsx).
// Each rule is a pure function from a file's text to problems that name the file and line,
// so it is tested twice: on small fixtures (the rule flags what it should, and comments
// neither trigger nor hide a match) and on the real files (which must have no problems).
// Nothing here renders or fetches.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SRC = join(ROOT, 'src');
const GLOBAL_CSS = 'src/styles.css';

/** A screen at least this wide is not "narrow": 20rem = 320px, the smallest phone. */
const NARROW_PX = 320;
/** The widest fixed width, minimum width, flex basis or grid minimum allowed on a narrow screen: 18rem. */
const MAX_NARROW_PX = 288;
const REM = 16;

/** `white-space: nowrap` is allowed on `.visually-hidden` and on exactly these selectors. */
const NOWRAP_VISUALLY_HIDDEN = '.visually-hidden';
const NOWRAP_ALLOWED = [
  '.learner-pill > :not(select)', // the learner pill keeps its name on one line (src/styles.css)
  '.main-nav a', // bottom-bar labels stay on one line (src/styles.css)
  '.import-table th', // the preview table scrolls nowhere; its headings stay short (src/features/words/import.css)
  '.import-table td:nth-child(5)', // the short part-of-speech cell, only on wide screens (src/features/words/import.css)
];
/** Selectors allowed `overflow: auto` or `scroll` on both axes (single value). Prefer `overflow-y`. */
const OVERFLOW_BOTH_AXES_ALLOWED: string[] = [];

interface Problem {
  file: string;
  line: number;
  message: string;
}

const format = (problems: Problem[]) => problems.map((p) => `${p.file}:${p.line}: ${p.message}`);

// --- reading the sources ---

function walk(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((p) => join(dir, p))
    .filter((p) => /\.[a-z]+$/.test(p));
}

const rel = (path: string) => relative(ROOT, path).split('\\').join('/');
const read = (path: string) => readFileSync(path, 'utf8');

const allFiles = walk(SRC);
const cssFiles = allFiles.filter((f) => f.endsWith('.css')).map(rel);
const isTest = (f: string) => /\.test\.tsx?$/.test(f);
const sourceFiles = allFiles.filter((f) => /\.tsx?$/.test(f) && !isTest(f)).map(rel);
const tsxFiles = sourceFiles.filter((f) => f.endsWith('.tsx'));
const text = (file: string) => read(join(ROOT, file));

// --- CSS parsing ---

interface Decl {
  file: string;
  line: number;
  prop: string;
  value: string;
  /** The nearest enclosing rule's selector list (empty for a declaration inside only an at-rule). */
  selector: string;
  /** Preludes of the enclosing at-rules, outermost first, for example `@media (min-width: 40rem)`. */
  at: string[];
}

/** Blanks out comments, keeping every newline so line numbers stay right. */
function stripCssComments(css: string): string {
  let out = '';
  let quote = '';
  for (let i = 0; i < css.length; i += 1) {
    const c = css[i] as string;
    if (quote) {
      out += c;
      if (c === '\\') out += css[++i] ?? '';
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
      out += c;
    } else if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      const stop = end === -1 ? css.length : end + 2;
      out += css.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop - 1;
    } else out += c;
  }
  return out;
}

function parseCss(file: string, css: string): Decl[] {
  const src = stripCssComments(css);
  const decls: Decl[] = [];
  const stack: Array<{ kind: 'at' | 'rule'; prelude: string; selector: string }> = [];
  let buf = '';
  let bufLine = 1;
  let line = 1;
  let paren = 0;
  let quote = '';

  const flush = () => {
    const raw = buf.trim();
    buf = '';
    const colon = raw.indexOf(':');
    if (raw === '' || colon === -1 || stack.length === 0) return;
    const prop = raw.slice(0, colon).trim();
    decls.push({
      file,
      line: bufLine,
      prop: prop.startsWith('--') ? prop : prop.toLowerCase(),
      value: raw.slice(colon + 1).replace(/\s*!\s*important\s*$/i, '').trim(),
      selector: stack.reduceRight((found, b) => found || (b.kind === 'rule' ? b.selector : ''), ''),
      at: stack.filter((b) => b.kind === 'at').map((b) => b.prelude),
    });
  };

  for (let i = 0; i < src.length; i += 1) {
    const c = src[i] as string;
    if (c === '\n') line += 1;
    if (quote) {
      buf += c;
      if (c === '\\') buf += src[++i] ?? '';
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') paren += 1;
    else if (c === ')') paren = Math.max(0, paren - 1);
    else if (paren === 0 && (c === '{' || c === '}' || c === ';')) {
      if (c === '{') {
        const prelude = buf.trim().replace(/\s+/g, ' ');
        const parent = stack.reduceRight((found, b) => found || (b.kind === 'rule' ? b.selector : ''), '');
        const selector = parent && prelude.includes('&') ? prelude.replaceAll('&', parent) : prelude;
        stack.push({ kind: prelude.startsWith('@') ? 'at' : 'rule', prelude, selector });
        buf = '';
      } else {
        flush();
        if (c === '}') stack.pop();
      }
      continue;
    }
    if (buf.trim() === '' && c.trim() !== '') bufLine = line;
    buf += c;
  }
  return decls;
}

const selectorsOf = (selector: string) => selector.split(',').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);

/** Removes `url(...)` (its data and fragment text is not a colour) and quoted strings from a value. */
const withoutUrls = (value: string) => value.replace(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)/gi, 'url()');

// --- rule: no colours outside src/styles.css ---

const HEX_COLOUR = /(?<![\w&-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/;
const FUNCTION_COLOUR = /\b(?:rgb|hsl)a?\s*\(/i;

function cssColourProblems(file: string, decls: Decl[]): Problem[] {
  if (file === GLOBAL_CSS) return [];
  return decls.flatMap((d) => {
    const value = withoutUrls(d.value);
    const hit = HEX_COLOUR.exec(value)?.[0] ?? FUNCTION_COLOUR.exec(value)?.[0];
    return hit ? [{ file, line: d.line, message: `colour "${hit.trim()}" in ${d.prop}; use a variable from src/styles.css` }] : [];
  });
}

// --- rule: no physical left/right ---

const PHYSICAL_PROP =
  /^(?:left|right|(?:margin|padding|scroll-margin|scroll-padding)-(?:left|right)|border-(?:left|right)(?:-.+)?|border-(?:top|bottom)-(?:left|right)-radius)$/;
/** `left` or `right` as a whole word in a value, outside strings, url() and names such as var(--pad-left). */
const hasPhysicalValue = (value: string) => /(?<![\w-])(?:left|right)(?![\w-])/i.test(withoutUrls(value).replace(/"[^"]*"|'[^']*'/g, '""'));

/** Shorthands whose four values run top, right, bottom, left: a different second and fourth value is a physical left/right. */
const FOUR_SIDE_PROPS = new Set(['margin', 'padding', 'inset', 'border-width', 'border-style', 'border-color', 'scroll-margin', 'scroll-padding']);

function physicalProblems(file: string, decls: Decl[]): Problem[] {
  return decls.flatMap((d) => {
    if (PHYSICAL_PROP.test(d.prop)) {
      return [{ file, line: d.line, message: `physical property "${d.prop}"; use the logical one (inline-start, inline-end)` }];
    }
    if (hasPhysicalValue(d.value)) {
      return [{ file, line: d.line, message: `physical value "${d.prop}: ${d.value}"; use start or end` }];
    }
    if (FOUR_SIDE_PROPS.has(d.prop)) {
      const sides = splitSpaces(d.value);
      if (sides.length === 4 && (sides[1] as string).toLowerCase() !== (sides[3] as string).toLowerCase()) {
        return [{ file, line: d.line, message: `physical value "${d.prop}: ${d.value}"; the right (${sides[1]}) and left (${sides[3]}) differ, so use the logical longhands` }];
      }
    }
    return [];
  });
}

// --- rule: no `transition: all` ---

function transitionProblems(file: string, decls: Decl[]): Problem[] {
  return decls
    .filter(
      (d) =>
        (d.prop === 'transition' && /(?:^|[\s,])all(?![\w-])/i.test(d.value)) ||
        (d.prop === 'transition-property' && /(?:^|,)\s*all\b/i.test(d.value)),
    )
    .map((d) => ({ file, line: d.line, message: `"${d.prop}: ${d.value}"; name the properties` }));
}

// --- rule: `outline: none` only on .app-main ---

function outlineProblems(file: string, decls: Decl[]): Problem[] {
  return decls
    .filter((d) => (d.prop === 'outline' && /^(?:none|0)\b/i.test(d.value)) || (d.prop === 'outline-style' && /^none\b/i.test(d.value)))
    .filter((d) => !selectorsOf(d.selector).every((s) => /^\.app-main(?::focus(?:-visible)?)?$/.test(s)))
    .map((d) => ({ file, line: d.line, message: `"${d.prop}: ${d.value}" on "${d.selector}"; only .app-main may drop its outline` }));
}

// --- rule: every var(--x) is defined ---

function customProps(decls: Decl[]): Set<string> {
  return new Set(decls.filter((d) => d.prop.startsWith('--')).map((d) => d.prop));
}

function varProblems(file: string, decls: Decl[], defined: ReadonlySet<string>): Problem[] {
  const own = customProps(decls);
  return decls.flatMap((d) =>
    Array.from(d.value.matchAll(/var\(\s*(--[\w-]+)/g))
      .map((m) => m[1] as string)
      .filter((name) => !defined.has(name) && !own.has(name))
      .map((name) => ({ file, line: d.line, message: `var(${name}) is defined neither in ${GLOBAL_CSS} nor in this file` })),
  );
}

// --- rule: narrow screens ---

/** The `min-width` a screen must have for an at-rule to apply, in px; 0 when some query in its list applies without one. */
function minWidthPx(prelude: string): number {
  if (!/^@media/i.test(prelude)) return 0;
  const queries = prelude.replace(/^@media\s*/i, '').split(',');
  return Math.min(
    ...queries.map((query) => {
      if (/^\s*not\b|\bor\b/i.test(query)) return 0;
      const found = Array.from(
        query.matchAll(/(?:min-width\s*:|\bwidth\s*>=?)\s*(-?[\d.]+)(rem|em|px)|(-?[\d.]+)(rem|em|px)\s*<=?\s*width\b/gi),
        (m) => Number(m[1] ?? m[3]) * ((m[2] ?? m[4])?.toLowerCase() === 'px' ? 1 : REM),
      );
      return Math.max(0, ...found);
    }),
  );
}

const appliesToNarrow = (d: Decl) => d.at.every((a) => minWidthPx(a) <= NARROW_PX);

type Token = string;

const TOKEN = /\s*(?:(-?\+?(?:\d+\.?\d*|\.\d+)(?:%|[a-zA-Z]+)?)|([a-zA-Z-][\w-]*\()|(-{0,2}[a-zA-Z_][\w-]*)|([()+\-*/,]))/y;

function tokenize(value: string): Token[] | null {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < value.length) {
    if (/^\s*$/.test(value.slice(TOKEN.lastIndex))) break;
    const m = TOKEN.exec(value);
    if (!m) return null;
    tokens.push((m[1] ?? m[2] ?? m[3] ?? m[4]) as string);
  }
  return tokens;
}

const UNIT_PX: Record<string, number> = {
  px: 1,
  rem: REM,
  em: REM,
  ch: 8,
  ex: 8,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  in: 96,
  pt: 96 / 72,
  pc: 16,
  // Relative to the width of the screen or the container: at most the whole of it.
  '%': 0,
  vw: 0,
  vmin: 0,
  dvw: 0,
  svw: 0,
  lvw: 0,
  // Relative to the height, which is far more than 18rem on a narrow phone: measured on a 1000px tall screen.
  vh: 10,
  vmax: 10,
  dvh: 10,
  svh: 10,
  lvh: 10,
  cqw: 0,
  cqi: 0,
  '': 1,
};

const KEYWORDS = new Set(['auto', 'none', 'content', '-webkit-fill-available', '-moz-available', 'fit-content', 'min-content', 'max-content', 'stretch', 'initial', 'inherit', 'unset', 'revert', 'normal']);

class Unevaluable extends Error {}

/**
 * The largest size, in px, a CSS length expression can take on a narrow screen. A percentage or
 * a screen-relative unit counts as 0 (it cannot exceed the screen), so `min(28rem, 100%)` and
 * `min(28rem, calc(100% - 2rem))` are small and a bare `28rem` is 448. Throws `Unevaluable`
 * for anything it cannot read, so an odd value fails loudly instead of passing.
 */
function maxPx(value: string, vars: ReadonlyMap<string, string[]>, depth = 0): number {
  const tokens = tokenize(value);
  if (!tokens || depth > 8) throw new Unevaluable(value);
  let at = 0;
  const peek = () => tokens[at];
  const next = () => tokens[at++];

  function args(): number[][] {
    // Called just after a function's "(": every comma-separated argument, up to the matching ")".
    const list: number[][] = [];
    for (;;) {
      list.push([sum()]);
      const t = next();
      if (t === ')') return list;
      if (t !== ',') throw new Unevaluable(value);
    }
  }
  function atom(): number {
    const t = next();
    if (t === undefined) throw new Unevaluable(value);
    if (t === '(') {
      const v = sum();
      if (next() !== ')') throw new Unevaluable(value);
      return v;
    }
    const num = /^(-?\+?(?:\d+\.?\d*|\.\d+))(%|[a-zA-Z]*)$/.exec(t);
    if (num) {
      const unit = (num[2] as string).toLowerCase();
      const factor = UNIT_PX[unit];
      if (factor === undefined) throw new Unevaluable(value);
      return Number(num[1]) * factor;
    }
    if (t.endsWith('(')) {
      const name = t.slice(0, -1).toLowerCase();
      if (name === 'var') {
        const prop = next();
        if (prop === undefined || !prop.startsWith('--')) throw new Unevaluable(value);
        const defs = vars.get(prop);
        let fallback = '';
        if (peek() === ',') {
          next();
          let open = 1;
          const parts: string[] = [];
          while (open > 0) {
            const x = next();
            if (x === undefined) throw new Unevaluable(value);
            if (x === '(' || x.endsWith('(')) open += 1;
            if (x === ')') open -= 1;
            if (open > 0) parts.push(x);
          }
          fallback = parts.join(' ');
        } else if (next() !== ')') throw new Unevaluable(value);
        if (defs && defs.length > 0) return Math.max(...defs.map((d) => maxPx(d, vars, depth + 1)));
        if (fallback !== '') return maxPx(fallback, vars, depth + 1);
        throw new Unevaluable(`${value} (undefined ${prop})`);
      }
      if (name === 'env') {
        for (let open = 1; open > 0; ) {
          const x = next();
          if (x === undefined) throw new Unevaluable(value);
          if (x === '(' || x.endsWith('(')) open += 1;
          if (x === ')') open -= 1;
        }
        return 0;
      }
      const list = args().map((a) => a[0] as number);
      if (name === 'calc' || name === 'fit-content') return list[0] as number;
      if (name === 'min') return Math.min(...list);
      if (name === 'max') return Math.max(...list);
      if (name === 'clamp' && list.length === 3) return Math.max(list[0] as number, Math.min(list[1] as number, list[2] as number));
      throw new Unevaluable(value);
    }
    if (KEYWORDS.has(t.toLowerCase())) return 0;
    throw new Unevaluable(value);
  }
  function prod(): number {
    let v = atom();
    while (peek() === '*' || peek() === '/') {
      const op = next();
      const r = atom();
      v = op === '*' ? v * r : r === 0 ? v : v / r;
    }
    return v;
  }
  function sum(): number {
    let v = prod();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const r = prod();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }

  const result = sum();
  if (at !== tokens.length) throw new Unevaluable(value);
  return result;
}

/** Splits at top-level whitespace (not inside parentheses). */
function splitSpaces(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of value) {
    if (c === '(') depth += 1;
    if (c === ')') depth -= 1;
    if (/\s/.test(c) && depth === 0) {
      if (cur) parts.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur) parts.push(cur);
  return parts;
}

/** The first argument of each `minmax(` in a value. */
function minmaxMinimums(value: string): string[] {
  const found: string[] = [];
  const re = /minmax\(/gi;
  for (let m = re.exec(value); m; m = re.exec(value)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    let first = '';
    for (; i < value.length && depth > 0; i += 1) {
      const c = value[i];
      if (c === '(') depth += 1;
      else if (c === ')') depth -= 1;
      else if (c === ',' && depth === 1 && first === '') first = value.slice(start, i);
    }
    found.push(first || value.slice(start, i - 1));
  }
  return found;
}

const SIZE_PROPS = new Set(['width', 'inline-size', 'min-width', 'min-inline-size', 'flex-basis']);
const GRID_PROPS = new Set(['grid', 'grid-template-columns', 'grid-template-rows', 'grid-template', 'grid-auto-columns', 'grid-auto-rows']);

interface NarrowResult {
  problems: Problem[];
  /** How many sizes were measured, so a test can see the rule had work to do. */
  measured: number;
}

function narrowSizeProblems(file: string, decls: Decl[], vars: ReadonlyMap<string, string[]>): NarrowResult {
  const problems: Problem[] = [];
  let measured = 0;
  const check = (d: Decl, label: string, expr: string) => {
    measured += 1;
    try {
      const px = maxPx(expr, vars);
      if (px > MAX_NARROW_PX) {
        problems.push({
          file,
          line: d.line,
          message: `${label} "${expr}" is ${Math.round(px)}px, over 18rem (288px) on a narrow screen; wrap it in min(..., 100%)`,
        });
      }
    } catch (err) {
      problems.push({ file, line: d.line, message: `${label} "${expr}" cannot be measured (${(err as Error).message})` });
    }
  };
  for (const d of decls.filter(appliesToNarrow)) {
    const value = withoutUrls(d.value);
    if (SIZE_PROPS.has(d.prop)) check(d, d.prop, value);
    else if (d.prop === 'flex') {
      const basis = splitSpaces(value).filter((t) => !/^[\d.]+$/.test(t) && !/^(?:none|auto|initial)$/i.test(t));
      for (const t of basis) check(d, 'flex basis', t);
    } else if (GRID_PROPS.has(d.prop)) {
      for (const min of minmaxMinimums(value)) check(d, `${d.prop} minmax() minimum`, min);
    }
  }
  return { problems, measured };
}

// --- rule: no horizontal scrolling ---

function overflowProblems(file: string, decls: Decl[]): Problem[] {
  const problems: Problem[] = [];
  for (const d of decls) {
    const scrolls = (v: string) => /^(?:auto|scroll)$/i.test(v);
    const tokens = splitSpaces(d.value);
    if ((d.prop === 'overflow-x' || d.prop === 'overflow-inline') && scrolls(tokens[0] ?? '')) {
      problems.push({ file, line: d.line, message: `"${d.prop}: ${d.value}" scrolls sideways; use overflow-wrap or overflow-y` });
    } else if (d.prop === 'overflow') {
      if (tokens.length >= 2 && scrolls(tokens[0] as string)) {
        problems.push({ file, line: d.line, message: `"overflow: ${d.value}" scrolls sideways; use overflow-y` });
      } else if (tokens.length === 1 && scrolls(tokens[0] as string)) {
        const listed = selectorsOf(d.selector).every((s) => OVERFLOW_BOTH_AXES_ALLOWED.includes(s));
        if (!listed) {
          problems.push({ file, line: d.line, message: `"overflow: ${d.value}" on "${d.selector}" scrolls both ways; use overflow-y or list the selector` });
        }
      }
    }
  }
  return problems;
}

// --- rule: white-space: nowrap only where listed ---

function nowrapSelectors(decls: Decl[]): Decl[] {
  return decls.filter((d) => (d.prop === 'white-space' || d.prop === 'text-wrap') && /\bnowrap\b/i.test(d.value));
}

function nowrapProblems(file: string, decls: Decl[]): Problem[] {
  return nowrapSelectors(decls)
    .filter((d) => !selectorsOf(d.selector).every((s) => s === NOWRAP_VISUALLY_HIDDEN || NOWRAP_ALLOWED.includes(s)))
    .map((d) => ({ file, line: d.line, message: `"${d.prop}: ${d.value}" on "${d.selector}"; only ${NOWRAP_VISUALLY_HIDDEN} and the listed selectors may not wrap` }));
}

// --- rules on TypeScript sources: no colours in TSX, no dialogs, no autoFocus ---

function parseTs(file: string, source: string): ts.SourceFile {
  return ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function visit(node: ts.Node, fn: (n: ts.Node) => void) {
  fn(node);
  ts.forEachChild(node, (child) => visit(child, fn));
}

const lineOf = (sf: ts.SourceFile, pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;

function tsxColourProblems(file: string, source: string): Problem[] {
  const sf = parseTs(file, source);
  const problems: Problem[] = [];
  visit(sf, (n) => {
    const isText =
      ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n);
    if (!isText) return;
    const raw = n.getText(sf);
    const m = HEX_COLOUR.exec(raw) ?? FUNCTION_COLOUR.exec(raw);
    if (m) problems.push({ file, line: lineOf(sf, n.getStart(sf) + m.index), message: `colour "${m[0].trim()}" in TSX; use a variable from src/styles.css` });
  });
  return problems;
}

function bannedCallProblems(file: string, source: string): Problem[] {
  const sf = parseTs(file, source);
  const problems: Problem[] = [];
  const BANNED = new Set(['confirm', 'alert']);
  const isGlobal = (e: ts.Node | undefined) => !!e && ts.isIdentifier(e) && ['window', 'globalThis'].includes(e.text);
  /** `const { confirm } = window`: the pattern's declaration reads from the global object. */
  const fromGlobal = (decl: ts.Node) => (ts.isVariableDeclaration(decl) || ts.isParameter(decl)) && isGlobal(decl.initializer);
  const bindingKey = (el: ts.BindingElement) => keyText(el.propertyName ?? el.name);
  const keyText = (name: ts.Node) => (ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : '');
  /** `({ confirm } = window)`: an object literal on the left of an assignment from the global object. */
  const isAssignedFromGlobal = (el: ts.Node) => {
    const lit = el.parent;
    return ts.isObjectLiteralExpression(lit) && ts.isBinaryExpression(lit.parent) && lit.parent.left === lit && isGlobal(lit.parent.right);
  };
  visit(sf, (n) => {
    const at = (node: ts.Node) => lineOf(sf, node.getStart(sf));
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && ['window', 'globalThis'].includes(n.expression.text) && BANNED.has(n.name.text)) {
      problems.push({ file, line: at(n), message: `${n.expression.text}.${n.name.text}; use the in-app dialog (ConfirmDialog)` });
    } else if (ts.isElementAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'window' && ts.isStringLiteralLike(n.argumentExpression) && BANNED.has(n.argumentExpression.text)) {
      problems.push({ file, line: at(n), message: `window["${n.argumentExpression.text}"]; use the in-app dialog (ConfirmDialog)` });
    } else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && BANNED.has(n.expression.text)) {
      problems.push({ file, line: at(n), message: `${n.expression.text}(); use the in-app dialog (ConfirmDialog)` });
    } else if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent) && fromGlobal(n.parent.parent) && BANNED.has(bindingKey(n))) {
      problems.push({ file, line: at(n), message: `{ ${bindingKey(n)} } taken from the global object; use the in-app dialog (ConfirmDialog)` });
    } else if (ts.isShorthandPropertyAssignment(n) && BANNED.has(n.name.text) && isAssignedFromGlobal(n)) {
      problems.push({ file, line: at(n), message: `{ ${n.name.text} } taken from the global object; use the in-app dialog (ConfirmDialog)` });
    } else if (ts.isPropertyAssignment(n) && BANNED.has(keyText(n.name)) && isAssignedFromGlobal(n)) {
      problems.push({ file, line: at(n), message: `{ ${keyText(n.name)} } taken from the global object; use the in-app dialog (ConfirmDialog)` });
    } else if (ts.isIdentifier(n) && /^autofocus$/i.test(n.text)) {
      problems.push({ file, line: at(n), message: `${n.text}; move focus on purpose, after a user action` });
    } else if (ts.isStringLiteralLike(n) && ts.isPropertyAssignment(n.parent) && n.parent.name === n && /^autofocus$/i.test(n.text)) {
      problems.push({ file, line: at(n), message: `"${n.text}"; move focus on purpose, after a user action` });
    }
  });
  return problems;
}

/** Relative `import './x.css'` specifiers of a TSX file, resolved to repo-relative paths. */
function cssImports(file: string, source: string): string[] {
  const sf = parseTs(file, source);
  const found: string[] = [];
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && st.moduleSpecifier.text.endsWith('.css')) {
      found.push(rel(resolve(dirname(join(ROOT, file)), st.moduleSpecifier.text)));
    }
  }
  return found;
}

// === the real sources ===

const declsByFile = new Map(cssFiles.map((f) => [f, parseCss(f, text(f))]));
const globalDecls = declsByFile.get(GLOBAL_CSS) ?? [];
const globalVars = customProps(globalDecls);

/** Every value each custom property is given, for measuring `var()` in widths. */
function varValues(decls: Decl[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const d of decls.filter((x) => x.prop.startsWith('--'))) map.set(d.prop, [...(map.get(d.prop) ?? []), d.value]);
  return map;
}

describe('the scan reads the sources it should', () => {
  it('finds the global stylesheet and every feature stylesheet', () => {
    expect(cssFiles).toEqual(
      expect.arrayContaining([
        GLOBAL_CSS,
        'src/features/review/review.css',
        'src/features/roots/roots.css',
        'src/features/settings/settings.css',
        'src/features/stories/stories.css',
        'src/features/words/import.css',
        'src/features/words/words.css',
      ]),
    );
    for (const f of cssFiles) expect(declsByFile.get(f)?.length ?? 0, `${f} parsed no declarations`).toBeGreaterThan(0);
  });

  it('finds the screens (TSX) and the whole source tree', () => {
    expect(tsxFiles).toEqual(expect.arrayContaining(['src/App.tsx', 'src/main.tsx', 'src/features/words/WordForm.tsx', 'src/features/stories/StoriesPage.tsx']));
    expect(sourceFiles.length).toBeGreaterThan(30);
    expect(sourceFiles.some(isTest)).toBe(false);
  });

  it('reads the custom properties of the global stylesheet', () => {
    expect(globalVars.size).toBeGreaterThan(20);
    expect(globalVars.has('--focus')).toBe(true);
  });
});

describe('colours live only in src/styles.css', () => {
  it('has no hex, rgb or hsl colour in any other stylesheet', () => {
    const problems = [...declsByFile].flatMap(([f, d]) => cssColourProblems(f, d));
    expect(format(problems)).toEqual([]);
  });

  it('has none in any TSX file', () => {
    expect(format(tsxFiles.flatMap((f) => tsxColourProblems(f, text(f))))).toEqual([]);
  });

  it('sees that the global stylesheet does define colours (the exemption is real)', () => {
    expect(globalDecls.some((d) => HEX_COLOUR.test(d.value))).toBe(true);
  });
});

describe('logical properties only', () => {
  it('uses no physical left/right property or value in any stylesheet', () => {
    expect(format([...declsByFile].flatMap(([f, d]) => physicalProblems(f, d)))).toEqual([]);
  });
});

describe('motion and focus', () => {
  it('never writes "transition: all"', () => {
    expect(format([...declsByFile].flatMap(([f, d]) => transitionProblems(f, d)))).toEqual([]);
    // The rule has transitions to look at.
    expect([...declsByFile.values()].flat().filter((d) => d.prop === 'transition').length).toBeGreaterThan(3);
  });

  it('removes an outline only on .app-main', () => {
    expect(format([...declsByFile].flatMap(([f, d]) => outlineProblems(f, d)))).toEqual([]);
    // Positive control: the one exemption exists, so the scan does see "outline: none".
    const dropped = [...declsByFile.values()].flat().filter((d) => d.prop === 'outline' && d.value === 'none');
    expect(dropped.map((d) => selectorsOf(d.selector))).toEqual([['.app-main:focus', '.app-main:focus-visible']]);
  });
});

describe('custom properties', () => {
  it('defines every var(--x) in src/styles.css or in the same file', () => {
    const problems = [...declsByFile].flatMap(([f, d]) => varProblems(f, d, globalVars));
    expect(format(problems)).toEqual([]);
    // The rule has uses to look at.
    const uses = [...declsByFile.values()].flat().filter((d) => d.value.includes('var(--'));
    expect(uses.length).toBeGreaterThan(100);
  });

  it('uses no var(--x) in TSX that src/styles.css does not define', () => {
    const problems = tsxFiles.flatMap((f) => {
      const sf = parseTs(f, text(f));
      const out: Problem[] = [];
      visit(sf, (n) => {
        if (!ts.isStringLiteralLike(n) && !ts.isTemplateHead(n)) return;
        for (const m of n.getText(sf).matchAll(/var\(\s*(--[\w-]+)/g)) {
          if (!globalVars.has(m[1] as string)) out.push({ file: f, line: lineOf(sf, n.getStart(sf) + (m.index ?? 0)), message: `var(${m[1]}) is not defined in ${GLOBAL_CSS}` });
        }
      });
      return out;
    });
    expect(format(problems)).toEqual([]);
  });
});

describe('stylesheets are loaded', () => {
  it('imports every stylesheet under src/features from a TSX file', () => {
    const imported = new Set(tsxFiles.flatMap((f) => cssImports(f, text(f))));
    const orphans = cssFiles.filter((f) => f.startsWith('src/features/') && !imported.has(f));
    expect(orphans.map((f) => `${f}:1: no TSX file imports this stylesheet`)).toEqual([]);
    expect(imported.has(GLOBAL_CSS)).toBe(true);
  });
});

describe('no browser dialogs and no autoFocus in src', () => {
  it('has no window.confirm, window.alert or autoFocus', () => {
    expect(format(sourceFiles.flatMap((f) => bannedCallProblems(f, text(f))))).toEqual([]);
  });
});

describe('narrow screens', () => {
  const vars = varValues(globalDecls);

  it('keeps every width, minimum width, flex basis and grid minimum within 18rem unless it can shrink', () => {
    let measured = 0;
    const problems = [...declsByFile].flatMap(([f, d]) => {
      const r = narrowSizeProblems(f, d, new Map([...vars, ...varValues(d)]));
      measured += r.measured;
      return r.problems;
    });
    expect(format(problems)).toEqual([]);
    expect(measured).toBeGreaterThan(15);
  });

  it('measures the dialog width as small: min(28rem, calc(100% - 2rem)) fits a 320px screen', () => {
    const dialog = globalDecls.filter((d) => d.selector === '.dialog' && d.prop === 'inline-size');
    expect(dialog.map((d) => d.value)).toEqual(['min(28rem, calc(100% - 2rem))']);
    expect(maxPx('min(28rem, calc(100% - 2rem))', new Map())).toBeLessThanOrEqual(MAX_NARROW_PX);
  });

  it('scrolls nowhere sideways: no overflow-x auto or scroll, and overflow auto or scroll only where listed', () => {
    expect(format([...declsByFile].flatMap(([f, d]) => overflowProblems(f, d)))).toEqual([]);
    // Positive control: the one scrolling list is vertical.
    const scrolling = [...declsByFile.values()].flat().filter((d) => d.prop === 'overflow-y' && d.value === 'auto');
    expect(scrolling.length).toBeGreaterThan(0);
  });

  it('keeps white-space: nowrap to .visually-hidden and the listed selectors, and the list has no stale entry', () => {
    expect(format([...declsByFile].flatMap(([f, d]) => nowrapProblems(f, d)))).toEqual([]);
    const used = new Set([...declsByFile.values()].flat().flatMap((d) => (nowrapSelectors([d]).length > 0 ? selectorsOf(d.selector) : [])));
    expect([...used].sort()).toEqual([NOWRAP_VISUALLY_HIDDEN, ...NOWRAP_ALLOWED].sort());
  });
});

// === the rules on fixtures: each flags what it should, and comments neither trigger nor hide ===

const decls = (css: string, file = 'src/features/x/x.css') => parseCss(file, css);

describe('the CSS reader', () => {
  it('reads selectors, nested at-rules, lines, and ignores comments, strings and url() data', () => {
    const css = [
      '/* a { color: #fff; } */', // 1
      '.a, .b {', // 2
      '  color: red; /* width: 40rem; */', // 3
      '  background: url("data:image/svg+xml;utf8,<svg fill=\'%23fff\'/>");', // 4
      '}', // 5
      '@media (max-width: 30rem) { .c { width: 10rem } }', // 6
    ].join('\n');
    expect(decls(css).map((d) => [d.line, d.selector, d.prop, d.at.length])).toEqual([
      [3, '.a, .b', 'color', 0],
      [4, '.a, .b', 'background', 0],
      [6, '.c', 'width', 1],
    ]);
  });
});

describe('rule fixtures', () => {
  const none = new Map<string, string[]>();

  it('colours: flags hex, rgb(a) and hsl(a) with the right line; allows src/styles.css, url() and comments', () => {
    const css = '/* #fff */\n.a { color: red; }\n.b { color: #FFF; border-color: rgba(0 0 0 / 50%); fill: hsl(0 0% 0%); }\n.c { /* rgb(1,2,3) */ background: url(#grad); }';
    const p = cssColourProblems('src/features/x/x.css', decls(css));
    expect(format(p)).toEqual([
      'src/features/x/x.css:3: colour "#FFF" in color; use a variable from src/styles.css',
      'src/features/x/x.css:3: colour "rgba(" in border-color; use a variable from src/styles.css',
      'src/features/x/x.css:3: colour "hsl(" in fill; use a variable from src/styles.css',
    ]);
    expect(cssColourProblems(GLOBAL_CSS, decls(css, GLOBAL_CSS))).toEqual([]);
  });

  it('colours in TSX: flags strings, templates and JSX text; ignores comments and hrefs', () => {
    const tsx = ['// color: #fff', 'const a = <p style={{ color: "#abc" }}>{/* #123456 */}</p>;', 'const b = `x ${a} rgb(0,0,0)`;', 'const c = <a href="#main">#main</a>;'].join('\n');
    expect(format(tsxColourProblems('src/A.tsx', tsx))).toEqual([
      'src/A.tsx:2: colour "#abc" in TSX; use a variable from src/styles.css',
      'src/A.tsx:3: colour "rgb(" in TSX; use a variable from src/styles.css',
    ]);
  });

  it('physical: flags left/right properties, corners and text-align, not logical ones or comments', () => {
    const css = '.a { margin-left: 1rem; padding-inline-start: 1rem; /* float: left */ }\n.b { text-align: right; border-top-left-radius: 4px; left: 0; float: inline-start; }\n.c { justify-content: right; }\n.d { background-position: left top; }\n.e { background: linear-gradient(to right, red, blue); }\n.f { text-align: right!important; }\n.g { content: "left"; margin: var(--pad-left); background: url(right.svg); }';
    expect(format(physicalProblems('f.css', decls(css)))).toEqual([
      'f.css:1: physical property "margin-left"; use the logical one (inline-start, inline-end)',
      'f.css:2: physical value "text-align: right"; use start or end',
      'f.css:2: physical property "border-top-left-radius"; use the logical one (inline-start, inline-end)',
      'f.css:2: physical property "left"; use the logical one (inline-start, inline-end)',
      'f.css:3: physical value "justify-content: right"; use start or end',
      'f.css:4: physical value "background-position: left top"; use start or end',
      'f.css:5: physical value "background: linear-gradient(to right, red, blue)"; use start or end',
      'f.css:6: physical value "text-align: right"; use start or end',
    ]);
  });

  it('transition: flags all (also in a list and as transition-property), allows named properties', () => {
    const css = '.a { transition: all 0.2s; }\n.b { transition: color 0.2s, all 1s; }\n.c { transition-property: all; }\n.d { transition: opacity .1s; /* transition: all */ }\n.e { transition: 0.2s ease all; }';
    expect(format(transitionProblems('f.css', decls(css)))).toEqual([
      'f.css:1: "transition: all 0.2s"; name the properties',
      'f.css:2: "transition: color 0.2s, all 1s"; name the properties',
      'f.css:3: "transition-property: all"; name the properties',
      'f.css:5: "transition: 0.2s ease all"; name the properties',
    ]);
  });

  it('outline: flags none and 0 off .app-main, allows .app-main and ignores comments', () => {
    const css = '.app-main:focus, .app-main:focus-visible { outline: none; }\n.btn:focus { outline: none; }\n.x { outline: 0; }\n.y { /* outline: none */ outline: 2px solid red; }\n.app-main-x { outline-style: none; }';
    expect(format(outlineProblems('f.css', decls(css)))).toEqual([
      'f.css:2: "outline: none" on ".btn:focus"; only .app-main may drop its outline',
      'f.css:3: "outline: 0" on ".x"; only .app-main may drop its outline',
      'f.css:5: "outline-style: none" on ".app-main-x"; only .app-main may drop its outline',
    ]);
  });

  it('var(): flags an undefined name, accepts one defined globally or in the same file, ignores comments', () => {
    const css = ':root { --own: 1px; }\n.a { margin: var(--own) var(--global) var(--missing, 2px); }\n/* .b { margin: var(--ghost); } */';
    expect(format(varProblems('f.css', decls(css), new Set(['--global'])))).toEqual([
      'f.css:2: var(--missing) is defined neither in src/styles.css nor in this file',
    ]);
  });

  describe('narrow widths', () => {
    const run = (css: string) => format(narrowSizeProblems('f.css', decls(css), none).problems);

    it('flags a bare width over 18rem for every size property, with file and line', () => {
      const css = ['.a { width: 28rem; }', '.b { inline-size: 450px; }', '.c { min-width: 20rem; }', '.d { min-inline-size: 19rem; }', '.e { flex-basis: 30rem; }', '.f { flex: 1 1 25rem; }'].join('\n');
      expect(run(css)).toEqual([
        'f.css:1: width "28rem" is 448px, over 18rem (288px) on a narrow screen; wrap it in min(..., 100%)',
        'f.css:2: inline-size "450px" is 450px, over 18rem (288px) on a narrow screen; wrap it in min(..., 100%)',
        'f.css:3: min-width "20rem" is 320px, over 18rem (288px) on a narrow screen; wrap it in min(..., 100%)',
        'f.css:4: min-inline-size "19rem" is 304px, over 18rem (288px) on a narrow screen; wrap it in min(..., 100%)',
        'f.css:5: flex-basis "30rem" is 480px, over 18rem (288px) on a narrow screen; wrap it in min(..., 100%)',
        'f.css:6: flex basis "25rem" is 400px, over 18rem (288px) on a narrow screen; wrap it in min(..., 100%)',
      ]);
    });

    it('flags a grid minmax() minimum over 18rem, including inside repeat()', () => {
      const css = '.a { grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); }\n.b { grid-template-columns: minmax(0, 40rem) 1fr; }\n.c { grid: auto / repeat(auto-fit, minmax(20rem, 1fr)); }';
      expect(run(css)).toEqual([
        'f.css:1: grid-template-columns minmax() minimum "20rem" is 320px, over 18rem (288px) on a narrow screen; wrap it in min(..., 100%)',
        'f.css:3: grid minmax() minimum "20rem" is 320px, over 18rem (288px) on a narrow screen; wrap it in min(..., 100%)',
      ]);
    });

    it('accepts exactly 18rem, min(..., 100%), the dialog form, percentages, auto and zero', () => {
      const css = [
        '.a { width: 18rem; }',
        '.b { width: min(40rem, 100%); }',
        '.c { inline-size: min(28rem, calc(100% - 2rem)); }',
        '.d { min-width: 0; width: 100%; flex: 1 1 0; flex-basis: auto; }',
        '.e { grid-template-columns: repeat(auto-fill, minmax(min(16rem, 100%), 1fr)); }',
        '.f { width: clamp(10rem, 50vw, 30rem); }',
      ].join('\n');
      expect(run(css)).toEqual([]);
    });

    it('does not accept a clamp(), calc() or height-based min() that can be wide', () => {
      expect(run('.a { width: clamp(20rem, 50vw, 30rem); }\n.b { width: calc(100% + 40rem); }\n.c { width: min(30rem, 100vh); }')).toHaveLength(3);
    });

    it('skips a min-width media block, but not max-width, hover or nested blocks without a wide minimum', () => {
      const css = [
        '@media (min-width: 40rem) { .a { width: 30rem; } }', // wide screens only
        '@media (min-width: 20rem) { .b { width: 30rem; } }', // 320px and up: applies to a 320px phone
        '@media (max-width: 30rem) { .c { width: 30rem; } }',
        '@media (hover: hover) { .d { width: 30rem; } }',
        '@media (min-width: 40rem) { @media (hover: hover) { .e { width: 30rem; } } }',
        '@media (width >= 48rem) { .f { width: 30rem; } }',
        '@media (min-width: 40rem), (hover: none) { .g { width: 30rem; } }', // the second query matches a phone
        '@media not all and (min-width: 40rem) { .h { width: 30rem; } }',
      ].join('\n');
      expect(run(css).map((m) => m.split(':')[1])).toEqual(['2', '3', '4', '7', '8']);
    });

    it('resolves var() through the stylesheet and a fallback, and fails loudly on one it cannot read', () => {
      const vars = new Map([['--w', ['30rem']]]);
      expect(format(narrowSizeProblems('f.css', decls('.a { width: var(--w); }'), vars).problems)).toHaveLength(1);
      expect(format(narrowSizeProblems('f.css', decls('.a { width: var(--w2, 10rem); }'), vars).problems)).toEqual([]);
      expect(run('.a { width: var(--nope); }')[0]).toContain('cannot be measured');
      expect(run('.a { width: 12wibble; }')[0]).toContain('cannot be measured');
    });

    it('ignores comments', () => {
      expect(run('/* .a { width: 60rem; } */\n.b { width: 10rem; /* width: 70rem */ }')).toEqual([]);
    });
  });

  it('overflow: flags overflow-x auto/scroll, a two-value overflow scrolling sideways, and an unlisted overflow auto', () => {
    const css = [
      '.a { overflow-x: auto; }', // 1
      '.b { overflow-x: scroll; }', // 2
      '.c { overflow: auto hidden; }', // 3
      '.d { overflow: scroll; }', // 4
      '.e { overflow: auto; }', // 5
      '.f { overflow-x: hidden; overflow-y: auto; overflow: hidden; overflow-wrap: anywhere; }', // 6 fine
      '/* .g { overflow-x: auto } */', // 7
    ].join('\n');
    expect(format(overflowProblems('f.css', decls(css))).map((m) => m.split(':').slice(0, 2).join(':'))).toEqual(['f.css:1', 'f.css:2', 'f.css:3', 'f.css:4', 'f.css:5']);
  });

  it('nowrap: flags any selector not listed (also in a list with a listed one), allows the listed ones', () => {
    const css = [
      '.visually-hidden { white-space: nowrap; }', // 1
      '.main-nav a { white-space: nowrap; }', // 2
      '.card h2 { white-space: nowrap; }', // 3
      '.visually-hidden, .tag { white-space: nowrap; }', // 4
      '.x { white-space: normal; /* white-space: nowrap */ }', // 5
      '.y { text-wrap: nowrap; }', // 6
    ].join('\n');
    expect(format(nowrapProblems('f.css', decls(css))).map((m) => m.split(':').slice(0, 2).join(':'))).toEqual(['f.css:3', 'f.css:4', 'f.css:6']);
  });

  it('dialogs and autoFocus: flags window.confirm/alert, bare calls, bracket access and autoFocus; ignores comments, strings and look-alikes', () => {
    const ts1 = [
      '// window.confirm("x"); autoFocus', // 1
      'const a = window.confirm("sure?");', // 2
      'window.alert("hi");', // 3
      'confirm("x");', // 4
      'const m = <input autoFocus />;', // 5
      'const n = window["alert"]("x");', // 6
      'const ok = "window.confirm autoFocus";', // 7
      'onConfirm(); const p = { confirmLabel: "ok" };', // 8
    ].join('\n');
    expect(format(bannedCallProblems('src/A.tsx', ts1)).map((m) => m.split(':').slice(0, 2).join(':'))).toEqual(['src/A.tsx:2', 'src/A.tsx:3', 'src/A.tsx:4', 'src/A.tsx:5', 'src/A.tsx:6']);
  });

  it('dialogs taken apart: flags const { confirm } = window, a renamed one, globalThis and an assignment; accepts other keys and other objects', () => {
    const src = [
      'const { confirm } = window;', // 1
      'const { alert } = window;', // 2
      'const { confirm: ask } = window;', // 3
      'const { "alert": tell } = globalThis;', // 4
      '({ confirm } = window);', // 5
      '({ confirm: ask } = window);', // 6
      'const { confirm: c2, alert: a2, innerWidth } = window;', // 7 (two)
      'const { innerWidth } = window;', // 8
      'const { confirm: ok } = dialogs;', // 9
      'const { confirm } = props;', // 10
      '// const { confirm } = window;', // 11
      'const s = "const { confirm } = window";', // 12
    ].join('\n');
    expect(format(bannedCallProblems('src/A.tsx', src)).map((m) => m.split(':').slice(0, 2).join(':'))).toEqual([
      'src/A.tsx:1',
      'src/A.tsx:2',
      'src/A.tsx:3',
      'src/A.tsx:4',
      'src/A.tsx:5',
      'src/A.tsx:6',
      'src/A.tsx:7',
      'src/A.tsx:7',
    ]);
  });

  it('autoFocus in an object: flags a quoted key, also in a JSX spread, and the unquoted key still; accepts a value or look-alike', () => {
    const src = [
      'const a = <input {...{ "autoFocus": true }} />;', // 1
      "const b = <input {...{ 'autoFocus': true }} />;", // 2
      'const c = <input {...{ autoFocus: true }} />;', // 3
      'const d = <input {...{ autoFocusLater: true }} />;', // 4
      'const e = { label: "autoFocus" };', // 5
      'const f = { "label": 1 };', // 6
    ].join('\n');
    expect(format(bannedCallProblems('src/A.tsx', src))).toEqual([
      'src/A.tsx:1: "autoFocus"; move focus on purpose, after a user action',
      'src/A.tsx:2: "autoFocus"; move focus on purpose, after a user action',
      'src/A.tsx:3: autoFocus; move focus on purpose, after a user action',
    ]);
  });

  it('physical four-value shorthands: flags a second and fourth value that differ, accepts equal ones, other counts and longhands', () => {
    const props = ['margin', 'padding', 'inset', 'border-width', 'border-style', 'border-color', 'scroll-margin', 'scroll-padding'];
    const bad = props.map((p, i) => `.a${i} { ${p}: 0 1rem 0 2rem; }`).join('\n');
    expect(format(physicalProblems('f.css', decls(bad)))).toEqual(
      props.map((p, i) => `f.css:${i + 1}: physical value "${p}: 0 1rem 0 2rem"; the right (1rem) and left (2rem) differ, so use the logical longhands`),
    );
    const good = [
      '.a { margin: 0 1rem 0 1rem; }',
      '.b { padding: 1px 2px 3px 2px; }',
      '.c { margin: 0 1rem; }',
      '.d { margin: 1px 2px 3px; }',
      '.e { margin: 1rem; }',
      '.f { inset: 0 var(--a) 0 var(--a); }',
      '.g { margin: 0 calc(1rem + 2px) 0 calc(1rem + 2px) !important; }',
      '.h { border-style: solid dashed solid dashed; }',
      '.i { margin-block: 0 1rem; margin-inline: 1rem 2rem; }',
      '.j { margin: 0 1REM 0 1rem; }',
    ].join('\n');
    expect(format(physicalProblems('f.css', decls(good)))).toEqual([]);
  });

  it('physical four-value shorthands: a function or var() counts as one value, and a differing pair inside them is reported', () => {
    const css = '.a { margin: 0 var(--x) 0 var(--y); }\n.b { padding: 0 calc(1rem + 2px) 0 calc(1rem + 3px); }';
    expect(format(physicalProblems('f.css', decls(css))).map((m) => m.split(':').slice(0, 2).join(':'))).toEqual(['f.css:1', 'f.css:2']);
  });

  it('narrow keywords: accepts flex-basis content, -webkit-fill-available and -moz-available; still flags a wide length next to them', () => {
    const css = [
      '.a { flex-basis: content; }', // 1
      '.b { width: -webkit-fill-available; }', // 2
      '.c { flex: 1 1 content; }', // 3
      '.d { inline-size: -moz-available; }', // 4
      '.e { flex-basis: 30rem; }', // 5
    ].join('\n');
    expect(format(narrowSizeProblems('f.css', decls(css), none).problems).map((m) => m.split(':').slice(0, 2).join(':'))).toEqual(['f.css:5']);
  });

  it('media ranges: (40rem <= width) is a wide-screen block like (width >= 40rem); a narrow lower bound still applies', () => {
    expect(minWidthPx('@media (40rem <= width)')).toBe(640);
    expect(minWidthPx('@media (40rem < width)')).toBe(640);
    expect(minWidthPx('@media (640px <= width <= 60rem)')).toBe(640);
    expect(minWidthPx('@media (width >= 40rem)')).toBe(640);
    expect(minWidthPx('@media (20rem <= width)')).toBe(320);
    expect(minWidthPx('@media (width <= 40rem)')).toBe(0);
    const css = '@media (40rem <= width) { .a { width: 30rem; } }\n@media (width <= 40rem) { .b { width: 30rem; } }\n@media (20rem <= width) { .c { width: 30rem; } }';
    expect(format(narrowSizeProblems('f.css', decls(css), none).problems).map((m) => m.split(':').slice(0, 2).join(':'))).toEqual(['f.css:2', 'f.css:3']);
  });

  it('stylesheet imports: resolves ./x.css relative to the importing file', () => {
    expect(cssImports('src/features/words/A.tsx', "import './a.css';\nimport { x } from './b';\nimport '../roots/roots.css';")).toEqual([
      'src/features/words/a.css',
      'src/features/roots/roots.css',
    ]);
  });
});
