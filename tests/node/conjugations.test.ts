// @vitest-environment node
// Holds the verb engine to the proofreading file tests/fixtures/conjugations.tsv: one row per
// form, each written down from the research report and the weak-verb table, not from the engine.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { conjugate } from '../../src/domain/morphology/conjugate';
import { RULE_NOTES } from '../../src/domain/morphology/ruleNotes';
import { FORM_SLOTS, FORMAL_SLOTS, type FormSlot, type VerbFacts } from '../../src/domain/morphology/types';
import { BINYANIM } from '../../src/domain/roots';
import { ROOT_FAMILIES } from '../../src/domain/seed/rootFamilies';
import type { Binyan } from '../../src/domain/types';

const nfc = (s: string) => s.normalize('NFC');

/** The least number of rows the file holds; rows must not vanish unnoticed. */
const MIN_ROWS = 716;

const COLUMNS = ['root', 'binyan', 'facts', 'slot', 'Hebrew', 'English label', 'proofread'];
const BINYAN_IDS: readonly string[] = BINYANIM.map((b) => b.id);
/** True when every character is a Hebrew letter (U+05D0 to U+05EA) or a niqqud mark (U+05B0 to U+05C7). */
const isHebrewOnly = (t: string) => t.length > 0 && Array.from(t).every((c) => { const n = c.codePointAt(0) ?? 0; return (n >= 0x5d0 && n <= 0x5ea) || (n >= 0x5b0 && n <= 0x5c7); });

/** The values a fact may be given in the file; `sin` stands alone and marks every ש with the sin dot. */
const FACT_VALUES: Record<string, readonly string[]> = {
  futureVowel: ['o', 'a', 'e'],
  infinitive: ['regular', 'merged', 'short'],
  infinitiveVowel: ['o', 'a'],
  presentType: ['active', 'stativeE', 'stativeO'],
  firstLetter: ['drops', 'stays', 'merges'],
  firstGuttural: ['open', 'closed'],
  middleVowel: ['u', 'i', 'o'],
  intensive: ['doubled', 'polel', 'vav'],
  lengthens: ['true', 'false'],
  irregular: ['lakach', 'amar', 'haya', 'yakhol', 'halakh', 'natan', 'hera', 'chaya'],
};

interface Row {
  line: number;
  root: string;
  binyan: string;
  facts: string;
  slot: string;
  hebrew: string;
  label: string;
  proofread: string;
}

function readRows(text: string): { header: string[]; rows: Row[] } {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const header = (lines[0] ?? '').split('\t');
  const rows = lines.slice(1).map((l, i) => {
    const c = l.split('\t');
    return {
      line: i + 2,
      root: c[0] ?? '',
      binyan: c[1] ?? '',
      facts: c[2] ?? '',
      slot: c[3] ?? '',
      hebrew: c[4] ?? '',
      label: c[5] ?? '',
      proofread: c[6] ?? '',
    };
  });
  return { header, rows };
}

/** Turns the facts column into engine facts, or throws on a fact name or value nobody knows. */
function parseFacts(root: string, text: string): Partial<VerbFacts> {
  const out: Record<string, unknown> = {};
  if (text === '' || text === '-') return out;
  for (const part of text.split(',')) {
    if (part === 'sin') {
      out.sin = Array.from(root).flatMap((c, i) => (c === 'ש' ? [i] : []));
      continue;
    }
    const [name, value, ...extra] = part.split('=');
    const allowed = name === undefined ? undefined : FACT_VALUES[name];
    if (!allowed || value === undefined || extra.length > 0 || !allowed.includes(value)) {
      throw new Error(`unknown fact "${part}"`);
    }
    out[name as string] = name === 'lengthens' ? value === 'true' : value;
  }
  return out as Partial<VerbFacts>;
}

const text = readFileSync(resolve(__dirname, '../fixtures/conjugations.tsv'), 'utf8');
const { header, rows } = readRows(text);
const key = (r: Row) => `${r.root}/${r.binyan}/${r.slot}`;

describe('conjugations.tsv file', () => {
  it('is UTF-8 with tabs and LF only, with no quotes', () => {
    expect(text).not.toContain('\r');
    expect(text).not.toContain('"');
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
    expect(text.endsWith('\n')).toBe(true);
  });

  it('has the seven columns in order and seven cells in every row', () => {
    expect(header).toEqual(COLUMNS);
    const bad = rows.filter((r) => text.split('\n')[r.line - 1]?.split('\t').length !== COLUMNS.length);
    expect(bad.map((r) => r.line)).toEqual([]);
  });

  it('keeps at least the rows that were written down', () => {
    expect(rows.length).toBeGreaterThanOrEqual(MIN_ROWS);
  });

  it('uses only known binyanim, slots and facts', () => {
    expect(rows.filter((r) => !BINYAN_IDS.includes(r.binyan)).map(key)).toEqual([]);
    expect(rows.filter((r) => !(FORM_SLOTS as readonly string[]).includes(r.slot)).map(key)).toEqual([]);
    const badFacts: string[] = [];
    for (const r of rows) {
      try {
        parseFacts(r.root, r.facts);
      } catch {
        badFacts.push(`${key(r)}: ${r.facts}`);
      }
    }
    expect(badFacts).toEqual([]);
  });

  it('has no formal slot, since formal forms are left out', () => {
    expect(rows.filter((r) => (FORMAL_SLOTS as readonly string[]).includes(r.slot)).map(key)).toEqual([]);
  });

  it('has no repeated row', () => {
    const seen = new Set<string>();
    const repeated: string[] = [];
    for (const r of rows) {
      const k = key(r);
      if (seen.has(k)) repeated.push(k);
      seen.add(k);
    }
    expect(repeated).toEqual([]);
  });

  it('has Hebrew letters and niqqud only, never an empty cell', () => {
    expect(rows.filter((r) => r.hebrew === '').map(key)).toEqual([]);
    expect(rows.filter((r) => r.hebrew !== '' && !isHebrewOnly(r.hebrew)).map(key)).toEqual([]);
    expect(rows.filter((r) => !/^[א-ת]{3,4}$/.test(r.root)).map(key)).toEqual([]);
  });

  it('has an English label on every row, the same words for a slot in every verb', () => {
    const bySlot = new Map<string, Set<string>>();
    for (const r of rows) {
      expect(r.label.trim(), key(r)).not.toBe('');
      bySlot.set(r.slot, (bySlot.get(r.slot) ?? new Set()).add(r.label));
    }
    expect([...bySlot].filter(([, labels]) => labels.size > 1).map(([slot]) => slot)).toEqual([]);
  });

  it('has proofread empty or yes on every row', () => {
    expect(rows.filter((r) => r.proofread !== '' && r.proofread !== 'yes').map(key)).toEqual([]);
  });

  it('keeps the verbs together, one block per root and binyan', () => {
    const closed = new Set<string>();
    let current = '';
    const split: string[] = [];
    for (const r of rows) {
      const verb = `${r.root}/${r.binyan}`;
      if (verb !== current) {
        if (closed.has(verb)) split.push(verb);
        if (current) closed.add(current);
        current = verb;
      }
    }
    expect(split).toEqual([]);
  });
});

describe('the engine builds every form in the file', () => {
  const verbs = new Map<string, Row[]>();
  for (const r of rows) verbs.set(`${r.root}/${r.binyan}`, [...(verbs.get(`${r.root}/${r.binyan}`) ?? []), r]);

  it.each([...verbs])('%s', (_name, verbRows) => {
    const first = verbRows[0] as Row;
    const result = conjugate(first.root, first.binyan as Binyan, parseFacts(first.root, first.facts));
    expect(result.ok, `${first.root}/${first.binyan} could not be built`).toBe(true);
    if (!result.ok) return;
    const wrong = verbRows
      .filter((r) => nfc(result.conjugation.forms[r.slot as FormSlot]?.hebrew ?? '') !== nfc(r.hebrew))
      .map((r) => `${key(r)}: file ${r.hebrew}, engine ${result.conjugation.forms[r.slot as FormSlot]?.hebrew ?? '(none)'}`);
    expect(wrong).toEqual([]);
  });

  it('gives the same facts on every row of a verb', () => {
    const mixed = [...verbs].filter(([, v]) => new Set(v.map((r) => r.facts)).size > 1).map(([k]) => k);
    expect(mixed).toEqual([]);
  });

  it('would fail on a form that differs from the engine by one vowel', () => {
    const r = rows.find((x) => x.root === 'כתב' && x.slot === 'past3ms') as Row;
    const result = conjugate(r.root, r.binyan as Binyan);
    expect(result.ok && nfc(result.conjugation.forms.past3ms?.hebrew ?? '')).toBe(nfc(r.hebrew));
    expect(nfc(r.hebrew.replace('ַ', 'ֵ'))).not.toBe(nfc(r.hebrew));
  });
});

describe('FORM_SLOTS', () => {
  it('has 28 unique ids and contains every formal slot', () => {
    expect(FORM_SLOTS).toHaveLength(28);
    expect(new Set(FORM_SLOTS).size).toBe(28);
    for (const slot of FORMAL_SLOTS) expect(FORM_SLOTS).toContain(slot);
  });
});

describe('RULE_NOTES examples', () => {
  const seedVerbs: { root: string; binyan: Binyan; facts?: Partial<VerbFacts> }[] = ROOT_FAMILIES.flatMap((f) =>
    f.words.filter((w) => w.partOfSpeech === 'verb' && w.binyan).map((w) => ({ root: f.root, binyan: w.binyan as Binyan })),
  );
  const fileVerbs = [...new Set(rows.map((r) => `${r.root}/${r.binyan}`))].map((k) => {
    const first = rows.find((r) => `${r.root}/${r.binyan}` === k) as Row;
    return { root: first.root, binyan: first.binyan as Binyan, facts: parseFacts(first.root, first.facts) };
  });
  const knownVerbs = new Set([...seedVerbs, ...fileVerbs].map((v) => `${v.root}/${v.binyan}`));

  const built = new Set<string>();
  for (const v of [...seedVerbs, ...fileVerbs]) {
    const r = conjugate(v.root, v.binyan, v.facts);
    if (r.ok) for (const f of Object.values(r.conjugation.forms)) built.add(nfc(f.hebrew));
  }

  /** Verb examples that no verb of the file or the seed builds: the verb the engine builds each from, and why it is outside. */
  const OUTSIDE: Record<string, { root: string; binyan: Binyan; slot: FormSlot; reason: string }> = {
    'yod.to_o': { root: 'ישב', binyan: 'hifil', slot: 'past3ms', reason: 'hif\'il of ישב is in neither the file nor the seed' },
    'hitpael.swap': { root: 'שמש', binyan: 'hitpael', slot: 'past3ms', reason: 'hitpa\'el of שמש is in neither the file nor the seed' },
    'hitpael.swap_change': { root: 'צלמ', binyan: 'hitpael', slot: 'past3ms', reason: 'hitpa\'el of צלמ is in neither the file nor the seed' },
    'hitpael.merged': { root: 'טהר', binyan: 'hitpael', slot: 'past3ms', reason: 'hitpa\'el of טהר is in neither the file nor the seed' },
    'dagesh.after_closed': { root: 'שבר', binyan: 'paal', slot: 'future3ms', reason: 'pa\'al of שבר is in neither the file nor the seed' },
    'dagesh.soft': { root: 'לבש', binyan: 'paal', slot: 'past3ms', reason: 'pa\'al of לבש is in neither the file nor the seed (its hitpa\'el is in the file)' },
  };

  const entries = Object.entries(RULE_NOTES).filter(([id]) => !id.startsWith('noun.'));

  it('treats every rule except the ten noun rules as a verb example', () => {
    expect(Object.keys(RULE_NOTES).filter((id) => id.startsWith('noun.')).sort()).toEqual([
      'noun.action',
      'noun.construct',
      'noun.construct_plural',
      'noun.construct_t',
      'noun.form_stored',
      'noun.owner',
      'noun.owner_plural',
      'noun.pattern_hint',
      'noun.regular_action',
      'noun.vowels_change',
    ]);
    expect(entries).toHaveLength(Object.keys(RULE_NOTES).length - 10);
  });

  it.each(entries.map(([id, note]) => [id, note.example] as const))('%s: the example is a built form or listed with a reason', (id, example) => {
    const listed = OUTSIDE[id];
    if (!listed) {
      expect(built.has(nfc(example)), `${example} is built for no verb of the file or the seed`).toBe(true);
      return;
    }
    expect(built.has(nfc(example)), `${example} is built by a verb of the file or the seed, so it needs no listing`).toBe(false);
    expect(knownVerbs.has(`${listed.root}/${listed.binyan}`), listed.reason).toBe(false);
    const r = conjugate(listed.root, listed.binyan);
    expect(r.ok && nfc(r.conjugation.forms[listed.slot]?.hebrew ?? '')).toBe(nfc(example));
  });
});
