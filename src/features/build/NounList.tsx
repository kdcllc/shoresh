// The nouns and adjectives of a root: the built-in ones, the built candidates, and the patterns not built.

import { useState, type ReactNode } from 'react';
import { HebrewText } from '../../components/HebrewText';
import { plainNounSpelling } from '../../domain/morphology/plainSpelling';
import type { NounCandidate, NounPattern } from '../../domain/morphology/types';
import type { SeedWord } from '../../domain/types';
import { BuiltHebrew, PlainLine } from './BuiltHebrew';
import { RuleNotes } from './ConjugationTable';
import { MixedText } from './MixedText';
import { NounForms, type InflectedNoun, type NounFormSaving } from './NounForms';

/** One noun on screen: a built-in word, a built candidate, or a built-in word equal to a candidate. */
export interface NounRow {
  id: string;
  hebrew: string;
  plural?: string;
  builtIn?: SeedWord;
  candidate?: NounCandidate;
  /** The meaning shown beside the word: its own for a built-in word, else what Pealim confirmed. */
  english?: string;
}

export function NounList({
  rows,
  notBuilt,
  status,
  formsOf,
  saving,
}: {
  rows: NounRow[];
  notBuilt: readonly NounPattern[];
  /** What is known of one noun: its label, notice and buttons; `extra` joins the buttons. */
  status: (row: NounRow, extra: ReactNode) => ReactNode;
  /** The construct and possessive forms of a noun; null for a word that gets none. */
  formsOf: (row: NounRow) => InflectedNoun | null;
  saving: NounFormSaving;
}) {
  const [open, setOpen] = useState<string | null>(null);
  /** The nouns whose forms are open: one does not close another, so no card moves under the finger. */
  const [formsOpen, setFormsOpen] = useState<readonly string[]>([]);

  function card(row: NounRow) {
    const candidate = row.candidate;
    const noun = formsOf(row);
    const showForms = formsOpen.includes(row.id);
    const why =
      candidate && candidate.rules.length > 0 ? (
        <button
          type="button"
          className="button why-button"
          aria-expanded={open === row.id}
          aria-controls={`noun-why-${row.id}`}
          onClick={() => setOpen(open === row.id ? null : row.id)}
        >
          Why this form?
        </button>
      ) : null;
    const formsButton = noun && (
      <button
        type="button"
        className="button forms-button"
        aria-expanded={showForms}
        aria-controls={`noun-forms-${row.id}`}
        aria-labelledby={`noun-forms-label-${row.id} noun-hebrew-${row.id}`}
        onClick={() => setFormsOpen(showForms ? formsOpen.filter((id) => id !== row.id) : [...formsOpen, row.id])}
      >
        <span id={`noun-forms-label-${row.id}`}>Forms: “book of”, “my book”</span>
      </button>
    );
    return (
      <li key={row.id} className="noun-item card">
        <div className="noun-head">
          <span id={`noun-hebrew-${row.id}`}>
            <BuiltHebrew text={row.hebrew} plain={plainNounSpelling(row.hebrew)} className="noun-hebrew" />
          </span>
          <PlainLine text={row.hebrew} plain={plainNounSpelling(row.hebrew)} />
          {row.plural && (
            <span className="noun-plural">
              plural <BuiltHebrew text={row.plural} plain={plainNounSpelling(row.plural)} />{' '}
              <PlainLine text={row.plural} plain={plainNounSpelling(row.plural)} />
            </span>
          )}
          {row.english && <span className="seed-english">{row.english}</span>}
        </div>
        {candidate && (
          <p className="root-help">
            <MixedText text={candidate.pattern.meaning} /> ({candidate.pattern.notation})
          </p>
        )}
        {status(
          row,
          <>
            {why}
            {formsButton}
          </>,
        )}
        {candidate && candidate.rules.length > 0 && (
          <div id={`noun-why-${row.id}`} aria-live="polite">
            {open === row.id && <RuleNotes rules={candidate.rules} />}
          </div>
        )}
        {noun && <div id={`noun-forms-${row.id}`}>{showForms && <NounForms rowId={row.id} noun={noun} saving={saving} />}</div>}
      </li>
    );
  }

  const builtIn = rows.filter((r) => r.builtIn);
  const possible = rows.filter((r) => !r.builtIn);
  return (
    <div className="noun-list">
      {rows.length === 0 && <p className="empty">No nouns are built for this root yet.</p>}
      {builtIn.length > 0 && (
        <section aria-labelledby="nouns-builtin-heading">
          <h3 id="nouns-builtin-heading">Built-in words</h3>
          <ul className="noun-items" aria-label="Built-in words">
            {builtIn.map(card)}
          </ul>
        </section>
      )}
      {possible.length > 0 && (
        <section aria-labelledby="nouns-possible-heading">
          <h3 id="nouns-possible-heading">Possible words</h3>
          <p className="root-help">Shoresh builds these from patterns. Many of them are not used in everyday Hebrew.</p>
          <ul className="noun-items" aria-label="Possible words">
            {possible.map(card)}
          </ul>
        </section>
      )}
      {notBuilt.length > 0 && (
        <section aria-labelledby="not-built-heading">
          <h3 id="not-built-heading">We cannot build these for this root yet</h3>
          <ul className="not-built">
            {notBuilt.map((pattern) => (
              <li key={pattern.id}>
                {pattern.notation} (<HebrewText text={pattern.hebrewName} />): <MixedText text={pattern.meaning} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
