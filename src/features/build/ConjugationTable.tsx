// A built conjugation, grouped by tense, each form a button that shows why it is built that way.
// This file also holds the one set of plain-English labels for slots and facts.

import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { BuiltHebrew, PlainLine } from './BuiltHebrew';
import { MixedText } from './MixedText';
import { plainVerbSpelling } from '../../domain/morphology/plainSpelling';
import { verbFormEnglish } from '../../domain/morphology/verbEnglish';
import { RULE_NOTES } from '../../domain/morphology/ruleNotes';
import { FORM_SLOTS, FORMAL_SLOTS, type Conjugation, type FactName, type FormSlot, type RuleId } from '../../domain/morphology/types';

/** Who each slot is for, in plain English. */
// eslint-disable-next-line react-refresh/only-export-components
export const SLOT_LABELS: Readonly<Record<FormSlot, string>> = {
  infinitive: 'to ...',
  presentMs: 'he, I, you (m.)',
  presentFs: 'she, I, you (f.)',
  presentMp: 'we, you, they (m.)',
  presentFp: 'we, you, they (f.)',
  past1s: 'I',
  past2ms: 'you (m.)',
  past2fs: 'you (f.)',
  past3ms: 'he',
  past3fs: 'she',
  past1p: 'we',
  past2mp: 'you (m. pl.)',
  past2fp: 'you (f. pl.)',
  past3p: 'they',
  future1s: 'I',
  future2ms: 'you (m.)',
  future2fs: 'you (f.)',
  future3ms: 'he',
  future3fs: 'she',
  future1p: 'we',
  future2mp: 'you (m. pl.)',
  future3mp: 'they (m.)',
  future2fp: 'you (f. pl.)',
  future3fp: 'they (f.)',
  imperativeMs: 'you (m.)',
  imperativeFs: 'you (f.)',
  imperativeP: 'you (pl.)',
  imperativeFp: 'you (f. pl.)',
};

/** The labels of the plural future rows while formal forms are hidden: the everyday form is for everyone. */
const PLAIN_LABELS: Readonly<Partial<Record<FormSlot, string>>> = { future2mp: 'you (pl.)', future3mp: 'they' };

const GROUPS: ReadonlyArray<{ id: string; title: string; prefix: string }> = [
  { id: 'infinitive', title: 'To ... (infinitive)', prefix: 'infinitive' },
  { id: 'present', title: 'Present', prefix: 'present' },
  { id: 'past', title: 'Past', prefix: 'past' },
  { id: 'future', title: 'Future', prefix: 'future' },
  { id: 'imperative', title: 'Commands (imperative)', prefix: 'imperative' },
];

/** The one sentence that stands in for a tense group the verb has no forms for. */
function missingText(group: string, { facts }: Conjugation): string {
  if (facts.irregular === 'haya' && group === 'present') return 'This verb has no present tense in everyday Hebrew.';
  if (facts.irregular === 'yakhol' && group === 'infinitive') return 'This verb has no infinitive.';
  if (facts.irregular === 'yakhol' && group === 'imperative') return 'This verb has no commands.';
  if ((facts.binyan === 'pual' || facts.binyan === 'hufal') && (group === 'infinitive' || group === 'imperative')) {
    return `${facts.binyan === 'pual' ? "Pu'al" : "Huf'al"} has no ${group === 'infinitive' ? 'infinitive' : 'commands'}.`;
  }
  return 'Shoresh cannot build this part for this verb.';
}

interface FactLabel {
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
}

const opt = (value: string, label = value) => ({ value, label });

/** The question and the choices of every fact the learner can set. `sin` is drawn by the screen (its label holds Hebrew). */
// eslint-disable-next-line react-refresh/only-export-components
export const FACT_LABELS: Readonly<Record<FactName, FactLabel>> = {
  sin: { label: 'Sound of the letter', options: [opt('shin', 'Shin (sh)'), opt('sin', 'Sin (s)')] },
  futureVowel: { label: 'Future sound: o / a / e', options: [opt('o'), opt('a'), opt('e')] },
  infinitive: {
    label: 'Shape of the infinitive',
    options: [opt('regular', 'Regular'), opt('merged', 'First letter merges with the next'), opt('short', 'Short, ending in -et or -at')],
  },
  infinitiveVowel: { label: 'Vowel of the infinitive: o / a', options: [opt('o'), opt('a')] },
  presentType: {
    label: 'Shape of the present',
    options: [opt('active', 'Active'), opt('stativeE', 'State verb with e'), opt('stativeO', 'State verb with o')],
  },
  firstLetter: {
    label: 'First letter (nun or yod) in the future',
    options: [opt('drops', 'Drops out'), opt('stays', 'Stays'), opt('merges', 'Merges with the next letter')],
  },
  firstGuttural: {
    label: 'First throat letter in the future',
    options: [opt('open', 'Takes a short vowel'), opt('closed', 'Closes the syllable')],
  },
  middleVowel: { label: 'Middle sound of the infinitive: u / i / o', options: [opt('u'), opt('i'), opt('o')] },
  intensive: {
    label: "How pi'el, pu'al and hitpa'el are built",
    options: [opt('doubled', 'Middle letter doubles'), opt('polel', 'Last letter repeats'), opt('vav', 'Middle vav stays a consonant')],
  },
  lengthens: {
    label: 'Vowel before a middle throat letter',
    options: [opt('true', 'Lengthens'), opt('false', 'Stays short')],
  },
};

export function RuleNotes({ rules }: { rules: readonly RuleId[] }) {
  return (
    <ul className="rule-notes">
      {rules.map((id) => {
        const note = RULE_NOTES[id];
        return (
          <li key={id}>
            <strong>
              <MixedText text={note.title} />
            </strong>
            <p>
              <MixedText text={note.text} />
            </p>
            <p>
              Example: <HebrewText text={note.example} />
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export function ConjugationTable({
  conjugation,
  showFormal,
  onShowFormal,
  selected,
  onSelect,
  header,
  notice,
  meaning,
}: {
  conjugation: Conjugation;
  showFormal: boolean;
  onShowFormal: (on: boolean) => void;
  selected: FormSlot | null;
  onSelect: (slot: FormSlot) => void;
  /** The open verb: its Hebrew, meaning, label and actions. */
  header: ReactNode;
  /** The notice of guesses, between the verb and the table. */
  notice: ReactNode;
  /** The open verb's English meaning; without it no form gets an English line. */
  meaning?: string;
}) {
  // The note to bring into view once a tap has opened it; closing, or any other change, leaves it null.
  const reveal = useRef<string | null>(null);
  useEffect(() => {
    const id = reveal.current;
    reveal.current = null;
    if (!id || !selected) return;
    const note = document.getElementById(id);
    // jsdom cannot scroll; block 'nearest' moves only a note that is not in view, and a tall one to its start.
    if (note && typeof note.scrollIntoView === 'function') {
      note.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'nearest' });
    }
  }, [selected]);
  /** One form as pointed text and as it is written without niqqud. */
  const spelling = (slot: FormSlot) => {
    const text = conjugation.forms[slot]?.hebrew ?? '';
    return { text, plain: plainVerbSpelling(text, slot, conjugation.facts.binyan) };
  };
  const hasFormal = FORMAL_SLOTS.some((slot) => conjugation.forms[slot]);
  return (
    <div className="conjugation">
      {header}
      {notice}
      <p className="root-help">
        Tap a form to see why it looks that way. <Link to="/help#plain-spelling">Spelling without niqqud</Link>
      </p>
      {hasFormal && (
        <label className="check-row">
          <input type="checkbox" checked={showFormal} onChange={(e) => onShowFormal(e.target.checked)} />
          Show formal forms
        </label>
      )}
      {GROUPS.map((group) => {
        const slots = FORM_SLOTS.filter(
          (slot) =>
            slot.startsWith(group.prefix) &&
            conjugation.forms[slot] &&
            (showFormal || !(FORMAL_SLOTS as readonly FormSlot[]).includes(slot)),
        );
        if (slots.length === 0) {
          const absent = Array.from(FORM_SLOTS).every((slot) => !slot.startsWith(group.prefix) || !conjugation.forms[slot]);
          if (!absent) return null;
          return (
            <section key={group.id} className="form-group" aria-labelledby={`form-group-${group.id}`}>
              <h3 id={`form-group-${group.id}`}>{group.title}</h3>
              <p className="root-help">{missingText(group.id, conjugation)}</p>
            </section>
          );
        }
        return (
          <section key={group.id} className="form-group" aria-labelledby={`form-group-${group.id}`}>
            <h3 id={`form-group-${group.id}`}>{group.title}</h3>
            <ul className="form-list">
              {slots.map((slot) => {
                const english = meaning ? verbFormEnglish(slot, meaning) : null;
                return (
                  <li key={slot} className="form-item">
                    <span className="form-who">{showFormal ? SLOT_LABELS[slot] : (PLAIN_LABELS[slot] ?? SLOT_LABELS[slot])}</span>
                    <button
                      type="button"
                      className="form-button"
                      aria-pressed={selected === slot}
                      aria-controls={`form-notes-${group.id}`}
                      onClick={() => {
                        reveal.current = selected === slot ? null : `form-notes-${group.id}`;
                        onSelect(slot);
                      }}
                    >
                      <BuiltHebrew {...spelling(slot)} />
                    </button>
                    <PlainLine {...spelling(slot)} />
                    {english !== null && <span className="form-english">{english}</span>}
                  </li>
                );
              })}
            </ul>
            <div id={`form-notes-${group.id}`} className="form-notes" aria-live="polite">
              {selected && slots.includes(selected) && conjugation.forms[selected] && (
                <>
                  <h4>
                    Why this form? <BuiltHebrew {...spelling(selected)} />
                  </h4>
                  <RuleNotes rules={conjugation.forms[selected]?.rules ?? []} />
                </>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
