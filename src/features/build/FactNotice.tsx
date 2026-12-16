// The notice of guesses: one closed line, and a labelled choice for each detail the learner can set.

import { useState, type ReactNode } from 'react';
import { HebrewText } from '../../components/HebrewText';
import type { FactName, VerbFacts } from '../../domain/morphology/types';
import { FACT_LABELS } from './ConjugationTable';

export type FactValue = VerbFacts[FactName];

const FACT_ORDER: readonly FactName[] = [
  'sin', 'firstLetter', 'futureVowel', 'infinitive', 'infinitiveVowel', 'presentType', 'firstGuttural', 'middleVowel', 'intensive', 'lengthens',
];

function valueText(name: FactName, value: FactValue): string {
  if (name === 'sin') return Array.isArray(value) && value.length > 0 ? 'Sin (s)' : 'Shin (sh)';
  return FACT_LABELS[name].options.find((o) => o.value === String(value))?.label ?? String(value);
}

function FactControl({
  name, value, guess, root, onChange,
}: {
  name: FactName;
  value: FactValue;
  /** The value the engine uses when nothing is chosen, when known. */
  guess: FactValue;
  root: string;
  onChange: (name: FactName, v: FactValue | undefined) => void;
}) {
  const info = FACT_LABELS[name];
  const id = `fact-${name}`;
  let current = '';
  if (name === 'sin') current = Array.isArray(value) ? (value.length > 0 ? 'sin' : 'shin') : '';
  else if (value !== undefined) current = String(value);
  const options = info.options.filter((o) => !(name === 'intensive' && o.value === 'vav' && Array.from(root)[1] !== 'ו'));
  const first = value !== undefined ? 'Let Shoresh guess again' : guess !== undefined ? `Guessed: ${valueText(name, guess)}` : 'Guessed by Shoresh';
  return (
    <div className="fact-control">
      <label htmlFor={id}>{name === 'sin' ? <>Sound of <HebrewText text={'ש'} /></> : info.label}</label>
      <select
        id={id}
        value={current}
        onChange={(e) => {
          const v = e.target.value;
          if (v === '') onChange(name, undefined);
          else if (name === 'sin') onChange(name, v === 'sin' ? Array.from(root).flatMap((c, i) => (c === 'ש' ? [i] : [])) : []);
          else onChange(name, name === 'lengthens' ? v === 'true' : (v as FactValue));
        }}
      >
        <option value="">{first}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function FactNotice({
  guessed, set, given, resolved, root, scope, forceOpen, subject, helpLink, onChange,
}: {
  guessed: readonly FactName[];
  set: readonly FactName[];
  given: Partial<VerbFacts>;
  /** The facts the engine used, when it says (verbs). */
  resolved?: Partial<VerbFacts>;
  root: string;
  /** One root and binyan (or the nouns): what the learner did with the notice holds only here. */
  scope: string;
  /** Open the notice although the learner has not: Pealim spells the verb differently. */
  forceOpen: boolean;
  subject: string;
  /** A link to the lesson on guesses; the caller makes it, so this file needs no router. */
  helpLink?: ReactNode;
  onChange: (name: FactName, v: FactValue | undefined) => void;
}) {
  const [mine, setMine] = useState<{ scope: string; open: boolean; used: boolean } | null>(null);
  const names = FACT_ORDER.filter((n) => guessed.includes(n) || set.includes(n));
  // A choice holds in its scope; a control that was used keeps the notice open; when Pealim's answer
  // changes whether it must open, an earlier tap on the summary no longer counts.
  const [seenForce, setSeenForce] = useState(forceOpen);
  if (seenForce !== forceOpen) {
    setSeenForce(forceOpen);
    if (mine && !mine.used) setMine(null);
  }
  if (names.length === 0) return null;
  const current = mine?.scope === scope ? mine : null;
  const open = current ? current.open : forceOpen;
  const guesses = names.filter((n) => guessed.includes(n)).length;
  const plural = (n: number) => `${n} ${n === 1 ? 'detail' : 'details'}`;
  const summary =
    guesses > 0
      ? `Shoresh guessed ${plural(guesses)} for ${subject}. Check ${guesses === 1 ? 'it' : 'them'}`
      : `You chose ${plural(names.length)} for ${subject}. Change ${names.length === 1 ? 'it' : 'them'}`;
  return (
    <section className="fact-notice card" aria-label="Guessed details">
      <button type="button" className="fact-summary" aria-expanded={open} aria-controls="fact-controls" onClick={() => setMine({ scope, open: !open, used: false })}>
        {summary}
      </button>
      <div id="fact-controls" className="fact-controls" hidden={!open}>
        <p>The table can be wrong if a guess is wrong. Pick the right choice and the table is built again.</p>
        {names.map((n) => (
          <FactControl
            key={n}
            name={n}
            value={given[n]}
            guess={resolved?.[n]}
            root={root}
            onChange={(name, v) => {
              setMine({ scope, open: true, used: true });
              onChange(name, v);
            }}
          />
        ))}
        {helpLink && <p>{helpLink}</p>}
      </div>
    </section>
  );
}
