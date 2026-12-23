// @vitest-environment node
// Holds the noun forms to tests/fixtures/noun-forms.tsv: one row per built-in noun, with the forms
// that show each of its stems.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inflectNoun, type NounFormSlot } from '../../src/domain/morphology/nounForms';
import { RULE_NOTES } from '../../src/domain/morphology/ruleNotes';
import { ROOT_FAMILIES } from '../../src/domain/seed/rootFamilies';
import type { Gender } from '../../src/domain/types';

const [header = '', ...rows] = readFileSync(resolve(process.cwd(), 'tests/fixtures/noun-forms.tsv'), 'utf8').trimEnd().split('\n');
const columns = header.split('\t').slice(2);
const nouns = ROOT_FAMILIES.flatMap((f) => f.words).filter((w) => w.partOfSpeech === 'noun');

describe('the noun forms file', () => {
  it('has one row for every built-in noun', () => {
    expect(rows.map((row) => row.split('\t')[0])).toEqual(nouns.map((w) => w.hebrew.normalize('NFC')));
  });

  it.each(rows.map((row) => [row.split('\t')[0] ?? '', row] as const))('%s has the forms of its row', (hebrew, row) => {
    const [, gender, ...cells] = row.split('\t');
    const r = inflectNoun({ hebrew, gender: gender as Gender });
    const got = columns.map((c) => (c === 'plural' ? r?.plural : r?.forms[c as NounFormSlot]?.hebrew) ?? '');
    expect(got).toEqual(cells);
  });
});

describe('the examples of the noun form notes', () => {
  it.each(['noun.construct', 'noun.construct_t', 'noun.construct_plural', 'noun.owner', 'noun.owner_plural', 'noun.vowels_change', 'noun.form_stored'] as const)(
    '%s: the example is a form that carries the note',
    (id) => {
      const carriers = nouns.flatMap((w) =>
        Object.values(inflectNoun({ hebrew: w.hebrew, gender: w.gender ?? 'masculine' })?.forms ?? {}).filter((f) => f.rules.includes(id)),
      );
      expect(carriers.map((f) => f.hebrew)).toContain(RULE_NOTES[id].example.normalize('NFC'));
    },
  );
});
