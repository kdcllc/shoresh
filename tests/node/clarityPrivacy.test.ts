// Keeps what Microsoft Clarity may see within what the app promises (the welcome page says all text is hidden).
// Rules read the sources: the page is masked, nothing unmasks it, no consent or identity call is made, and no
// text a learner wrote stands in an attribute that Clarity sends readable. Nothing here renders or fetches.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SRC = join(ROOT, 'src');

/** Attributes whose text Clarity can send readable. */
const READABLE_ARIA = ['aria-label', 'aria-description', 'aria-valuetext', 'aria-roledescription'];
/** Components whose `label` prop becomes an aria-label; callers must give a fixed string. */
const LABEL_COMPONENTS = ['Tabs', 'ProgressBar'];
/** The two files that pass that fixed `label` on as `aria-label={label}`. */
const LABEL_FORWARDERS = ['src/components/Tabs.tsx', 'src/components/ProgressBar.tsx'];
const FORM_FIELDS = ['input', 'select', 'textarea'];

interface Problem {
  file: string;
  line: number;
  message: string;
}

const format = (problems: Problem[]) => problems.map((p) => `${p.file}:${p.line}: ${p.message}`);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const isTest = (file: string) => /\.test\.tsx?$/.test(file);
const sources = walk(SRC)
  .filter((f) => /\.tsx?$/.test(f) && !isTest(f))
  .map((f) => ({ file: relative(ROOT, f).replaceAll('\\', '/'), text: readFileSync(f, 'utf8') }));

/** A string that is fixed at build time. */
function isFixed(node: ts.Expression | undefined): boolean {
  if (!node) return true;
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

function attributeValue(attr: ts.JsxAttribute): ts.Expression | undefined {
  const init = attr.initializer;
  if (!init) return undefined;
  if (ts.isStringLiteral(init)) return init;
  return ts.isJsxExpression(init) ? init.expression : undefined;
}

/** Problems with the attributes of one TSX file. */
export function attributeProblems(file: string, text: string): Problem[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const problems: Problem[] = [];
  const at = (node: ts.Node, message: string) =>
    problems.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, message });

  function visit(node: ts.Node): void {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      for (const attr of node.attributes.properties) {
        if (!ts.isJsxAttribute(attr)) continue;
        const name = attr.name.getText(sf);
        const value = attributeValue(attr);
        if (READABLE_ARIA.includes(name) && !isFixed(value)) {
          const forwarded = LABEL_FORWARDERS.includes(file) && name === 'aria-label' && value?.getText(sf) === 'label';
          if (!forwarded) at(attr, `${name} is built from an expression; use text on the page (visually hidden, or aria-labelledby)`);
        }
        if ((name === 'title' || name === 'alt') && FORM_FIELDS.includes(tag) && !isFixed(value)) {
          at(attr, `${name} on <${tag}> is built from an expression`);
        }
        if (name === 'download') at(attr, 'a download attribute puts a file name in the page');
        if (name === 'label' && LABEL_COMPONENTS.includes(tag) && !isFixed(value)) {
          at(attr, `label of <${tag}> is not a fixed string`);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return problems;
}

/** Calls that send a consent signal or tell Clarity who someone is. */
export function callProblems(file: string, text: string): Problem[] {
  const problems: Problem[] = [];
  text.split('\n').forEach((line, i) => {
    if (/\bClarity\s*\.\s*(consent|consentV2|identify|setTag)\b/.test(line) || /\bclarity\s*\(\s*['"](consent|consentv2|identify|set)['"]/i.test(line)) {
      problems.push({ file, line: i + 1, message: 'a consent, identify or tag call to Clarity' });
    }
  });
  return problems;
}

export function unmaskProblems(file: string, text: string): Problem[] {
  return text
    .split('\n')
    .flatMap((line, i) => (line.includes('data-clarity-unmask') ? [{ file, line: i + 1, message: 'data-clarity-unmask shows text to Clarity' }] : []));
}

export function maskProblems(html: string): string[] {
  const tag = /<html\b[^>]*>/i.exec(html)?.[0] ?? '';
  return /\sdata-clarity-mask="true"/.test(tag) ? [] : ['index.html: <html> has no data-clarity-mask="true"'];
}

const ADDERS = ['append', 'appendChild', 'prepend', 'insertBefore', 'insertAdjacentElement', 'replaceChildren', 'after', 'before', 'replaceWith'];

/** download() must not add its link to the document: Clarity watches the document and would read the file name. */
export function downloadProblems(text: string): string[] {
  const body = /export function download\([\s\S]*?\n\}/.exec(text)?.[0] ?? '';
  if (body === '') return ['AccountState.tsx: download() was not found'];
  const adders = new RegExp(`\\.\\s*(${ADDERS.join('|')})\\s*\\(`);
  return adders.test(body.replace(/\/\/.*$/gm, '')) ? ['AccountState.tsx: download() adds its link to the document'] : [];
}

const tsx = (code: string) => attributeProblems('x.tsx', code).map((p) => p.message);

describe('the rules on small fixtures', () => {
  it('flags an aria-label built from an expression and accepts a fixed one', () => {
    expect(tsx('const a = <b aria-label={`Rename ${n}`} />;')).toHaveLength(1);
    expect(tsx('const a = <b aria-label={name} />;')).toHaveLength(1);
    expect(tsx('const a = <b aria-label="Rename" />;')).toEqual([]);
    expect(tsx("const a = <b aria-label={'Rename'} />;")).toEqual([]);
  });

  it.each(['aria-description', 'aria-valuetext', 'aria-roledescription'])('flags %s built from an expression', (name) => {
    expect(tsx(`const a = <b ${name}={x} />;`)).toHaveLength(1);
  });

  it('flags a title or alt from an expression on a form field only', () => {
    expect(tsx('const a = <input title={t} />;')).toHaveLength(1);
    expect(tsx('const a = <select alt={t} />;')).toHaveLength(1);
    expect(tsx('const a = <textarea title={`x ${t}`} />;')).toHaveLength(1);
    expect(tsx('const a = <img alt={t} />;')).toEqual([]);
    expect(tsx('const a = <input title="Fixed" />;')).toEqual([]);
  });

  it('flags a download attribute', () => {
    expect(tsx('const a = <a download="x.json" />;')).toHaveLength(1);
  });

  it('flags a label of Tabs or ProgressBar that is not a fixed string', () => {
    expect(tsx('const a = <Tabs label={name} />;')).toHaveLength(1);
    expect(tsx('const a = <ProgressBar label={`${n} done`} />;')).toHaveLength(1);
    expect(tsx('const a = <Tabs label="Stories" />;')).toEqual([]);
    expect(tsx("const a = <ProgressBar label={'Progress'} />;")).toEqual([]);
  });

  it('lets only Tabs and ProgressBar forward their label', () => {
    expect(attributeProblems('src/components/Tabs.tsx', 'const a = <div aria-label={label} />;')).toEqual([]);
    expect(attributeProblems('src/components/Other.tsx', 'const a = <div aria-label={label} />;')).toHaveLength(1);
    expect(attributeProblems('src/components/Tabs.tsx', 'const a = <div aria-label={other} />;')).toHaveLength(1);
  });

  it('flags a consent, identify or tag call', () => {
    expect(callProblems('x.ts', 'Clarity.consent();')).toHaveLength(1);
    expect(callProblems('x.ts', 'Clarity.consentV2({});')).toHaveLength(1);
    expect(callProblems('x.ts', "Clarity.identify('a');")).toHaveLength(1);
    expect(callProblems('x.ts', "Clarity.setTag('a', 'b');")).toHaveLength(1);
    expect(callProblems('x.ts', "window.clarity('consent', true);")).toHaveLength(1);
    expect(callProblems('x.ts', 'Clarity.init(id);')).toEqual([]);
  });

  it('flags a missing mask and an unmask', () => {
    expect(maskProblems('<html lang="en" dir="ltr">')).toHaveLength(1);
    expect(maskProblems('<html lang="en" data-clarity-mask="true">')).toEqual([]);
    expect(unmaskProblems('x.tsx', '<p data-clarity-unmask="true">')).toHaveLength(1);
  });

  it.each(ADDERS)('flags a download() that adds its link with %s', (method) => {
    expect(downloadProblems(`export function download(t: string) {\n  document.body.${method}(a);\n  a.click();\n}\n`)).toHaveLength(1);
  });

  it('accepts a download() that clicks a link that is not in the document', () => {
    const detached = 'export function download(t: string) {\n  // never append it\n  a.click();\n}\n';
    expect(downloadProblems(detached)).toEqual([]);
  });
});

describe('the app sources', () => {
  it('index.html masks all text', () => {
    expect(maskProblems(readFileSync(join(ROOT, 'index.html'), 'utf8'))).toEqual([]);
  });

  it('nothing unmasks text, in the sources or in index.html', () => {
    const all = [...sources, { file: 'index.html', text: readFileSync(join(ROOT, 'index.html'), 'utf8') }];
    expect(format(all.flatMap((s) => unmaskProblems(s.file, s.text)))).toEqual([]);
  });

  it('no source sends a consent signal, an identity or a tag', () => {
    expect(format(sources.flatMap((s) => callProblems(s.file, s.text)))).toEqual([]);
  });

  it('no attribute that Clarity sends readable is built from a learner text', () => {
    expect(format(sources.filter((s) => s.file.endsWith('.tsx')).flatMap((s) => attributeProblems(s.file, s.text)))).toEqual([]);
  });

  it('the export link never enters the document', () => {
    expect(downloadProblems(readFileSync(join(SRC, 'state/AccountState.tsx'), 'utf8'))).toEqual([]);
  });
});
