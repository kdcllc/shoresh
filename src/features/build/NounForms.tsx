// The construct ("book of") and possessive ("my book") forms of one noun: which nouns get them, and the open list.
// Everything here is built by rule on the device; nothing is sent to Pealim.

import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { PealimEntry } from '../../domain/api';
import { inflectNoun, nounFormEnglish, NOUN_FORM_SLOTS, type NounForms as Forms, type NounFormSlot } from '../../domain/morphology/nounForms';
import { plainNounSpelling } from '../../domain/morphology/plainSpelling';
import type { Gender } from '../../domain/types';
import { BuiltHebrew, PlainLine } from './BuiltHebrew';
import { RuleNotes } from './ConjugationTable';
import type { NounRow } from './NounList';
import { AddFailure } from './WordStatus';

/** A noun with its built forms. */
export interface InflectedNoun {
  hebrew: string;
  english: string;
  gender: Gender;
  forms: Forms;
  /** A built noun that Pealim confirmed, not a word of Shoresh's own list. */
  confirmed: boolean;
}

/** The forms of a built-in noun or of a built noun found on Pealim; null for any other word, or when no form is built. */
// eslint-disable-next-line react-refresh/only-export-components
export function formsOfNoun(row: NounRow, match: PealimEntry | null): InflectedNoun | null {
  const pattern = row.candidate?.pattern;
  let noun: Omit<InflectedNoun, 'forms'>;
  if (row.builtIn) {
    const gender = row.builtIn.gender ?? pattern?.gender;
    if (row.builtIn.partOfSpeech !== 'noun' || gender === undefined) return null;
    noun = { hebrew: row.hebrew, english: row.builtIn.english, gender, confirmed: false };
  } else {
    // Pealim can list the same letters as an adjective, which takes no such endings.
    if (!match || !pattern || pattern.kind === 'adjective' || !/^noun/i.test(match.partOfSpeech.trim())) return null;
    // Pealim joins two spellings with `~`; the first is the one that Add saves.
    const hebrew = (match.hebrew.split('~')[0] ?? '').trim();
    noun = { hebrew, english: match.meaning, gender: pattern.gender, confirmed: true };
  }
  const forms = inflectNoun({ hebrew: noun.hebrew, gender: noun.gender, ...(row.plural ? { plural: row.plural } : {}) });
  return forms && NOUN_FORM_SLOTS.some((slot) => forms.forms[slot]) ? { ...noun, forms } : null;
}

/** The id under which one form is added; its status element is `status-<id>`. */
const formId = (rowId: string, slot: NounFormSlot) => `${rowId}:${slot}`;

/** What the page knows and does about saving words, the same for every noun. */
export interface NounFormSaving {
  /** Whether the learner's words have been read: until then neither Add nor Learned shows. */
  ready: boolean;
  ownedForm: (noun: InflectedNoun, slot: NounFormSlot) => boolean;
  adding: string | null;
  addFailed: string | null;
  onAdd: (id: string, noun: InflectedNoun, slot: NounFormSlot) => void;
}

export function NounForms({ rowId, noun, saving }: { rowId: string; noun: InflectedNoun; saving: NounFormSaving }) {
  const { ready, ownedForm, adding, addFailed, onAdd } = saving;
  const [why, setWhy] = useState<NounFormSlot | null>(null);
  const groups = [
    { prefix: 's.', title: 'Singular', hebrew: noun.hebrew },
    { prefix: 'p.', title: 'Plural', hebrew: noun.forms.plural },
  ];

  function item(slot: NounFormSlot) {
    const form = noun.forms.forms[slot];
    if (!form) return null;
    const id = formId(rowId, slot);
    const english = nounFormEnglish(slot, noun.english);
    const learned = ready && ownedForm(noun, slot);
    // Many buttons say the same: each also names its form, on the page and out of sight.
    const name = (
      <span className="visually-hidden">
        <BuiltHebrew text={form.hebrew} plain={form.plain} />, {english}
      </span>
    );
    return (
      <li key={slot} className="noun-form">
        <div className="noun-form-word">
          <BuiltHebrew text={form.hebrew} plain={form.plain} className="noun-form-hebrew" />
          <PlainLine text={form.hebrew} plain={form.plain} />
          <span className="form-who">{english}</span>
        </div>
        <div className="noun-form-actions" id={`status-${id}`} tabIndex={-1}>
          {learned && (
            <span className="badge seed-learned">
              Learned {name}
            </span>
          )}
          {ready && !learned && (
            <button type="button" className="button" disabled={adding !== null} onClick={() => onAdd(id, noun, slot)}>
              <span>
                {adding === id ? 'Adding…' : 'Add'} {name}
              </span>
            </button>
          )}
          <button
            type="button"
            className="button why-button"
            aria-expanded={why === slot}
            aria-controls={`why-${id}`}
            onClick={() => setWhy(why === slot ? null : slot)}
          >
            <span>
              Why? {name}
            </span>
          </button>
        </div>
        {addFailed === id && <AddFailure />}
        <div id={`why-${id}`} aria-live="polite">
          {why === slot && <RuleNotes rules={form.rules} />}
        </div>
      </li>
    );
  }

  return (
    <div className="noun-forms">
      {noun.confirmed && <p className="root-help">Pealim confirms the noun. These forms are built by rule.</p>}
      <p className="root-help">
        <Link to="/help#noun-forms">How these forms work</Link>
      </p>
      {groups.map(({ prefix, title, hebrew }) => {
        const slots = NOUN_FORM_SLOTS.filter((slot) => slot.startsWith(prefix) && noun.forms.forms[slot]);
        if (slots.length === 0) return null;
        const headingId = `noun-forms-${prefix}${rowId}`;
        return (
          <div key={prefix}>
            <h4 id={headingId}>
              {title} {hebrew && <BuiltHebrew text={hebrew} plain={plainNounSpelling(hebrew)} />}
            </h4>
            <ul className="noun-form-list" aria-labelledby={headingId}>
              {slots.map(item)}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
