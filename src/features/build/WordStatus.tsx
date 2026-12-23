// What is known of one built word: its label, Pealim's answer, and the buttons to check and add it.

import type { ReactNode } from 'react';
import { HebrewText } from '../../components/HebrewText';
import { labelOf, type View } from './wordLabels';

export function AddFailure() {
  return (
    <p className="error" role="alert">
      Could not add this word. Try again.
    </p>
  );
}

export function WordStatus({
  view, kind, irregular, ready, owned, adding, addFailed, running, extra, choices, hideFailure, quiet, onCheck, onAdd,
}: {
  view: View;
  kind: 'verb' | 'noun';
  /** Whether the open verb comes from a fixed list instead of a rule. */
  irregular?: boolean;
  /** Whether the learner's words have been read: until then neither Add nor Learned shows. */
  ready: boolean;
  owned: (hebrew: string, english: string) => boolean;
  adding: string | null;
  addFailed: string | null;
  running: boolean;
  /** A button of the caller that shares the row of the actions. */
  extra?: ReactNode;
  /** Whether the screen offers choices of details for this word. */
  choices?: boolean;
  /** A failure already shown elsewhere on the screen. */
  hideFailure?: string | null;
  /** Several words are being checked: changes are not read out, the progress line is. */
  quiet?: boolean;
  onCheck: (id: string) => void;
  onAdd: (view: View) => void;
}) {
  const { seed, match, check } = view;
  const hebrew = seed ? seed.hebrew : match?.entry.hebrew;
  const english = seed ? seed.english : (match?.entry.meaning ?? '');
  const isLearned = ready && hebrew !== undefined && owned(hebrew, english);
  const canAdd = ready && hebrew !== undefined && !isLearned;
  const label = check?.state === 'done' && !match ? 'Possible word, not confirmed' : labelOf(view);
  return (
    <div className="word-status" id={`status-${view.id}`} tabIndex={-1}>
      <p className="status-line" aria-live={quiet ? 'off' : 'polite'}>
        <span className={`badge status-${seed ? 'built' : match ? 'found' : 'possible'}`}>{label}</span>
        {check?.state === 'done' && !match && (
          <>
            {' '}
            <span className="badge status-possible">Not found on Pealim</span>
          </>
        )}
        {match && (
          <>
            {' '}
            <HebrewText text={match.entry.hebrew} /> <span>{match.entry.meaning}</span>
          </>
        )}
        {isLearned && <span className="badge seed-learned">Learned</span>}
      </p>
      {kind === 'verb' && (seed || match) && (
        <p className="root-help">
          {seed ? 'Built-in verb.' : 'Pealim confirms the verb.'}{' '}
          {irregular ? 'It is irregular, so its forms come from a fixed list in Shoresh.' : 'These forms are built by rule.'}
        </p>
      )}
      {match?.spelling === 'differs' && (
        <p className="root-help">
          {choices === false
            ? 'Pealim spells this verb differently, so some forms below may be wrong.'
            : 'The table may be wrong because a detail was guessed. Use the choices below to pick the right one, then check again.'}
        </p>
      )}
      {check?.state === 'done' && !match && <p className="root-help">Not found on Pealim with this spelling. It may still exist.</p>}
      {check?.state === 'failed' && check.failure !== hideFailure && (
        <p className="error" role="alert">
          {check.failure}
        </p>
      )}
      {check?.state === 'waiting' && <p role={quiet ? undefined : 'status'}>Pealim is busy. Waiting {check.waitSeconds} seconds…</p>}
      {check?.state === 'loading' && <p role={quiet ? undefined : 'status'}>{check.results.length > 0 ? 'Trying other spellings…' : 'Checking on Pealim…'}</p>}
      <div className="status-actions">
        {!seed && !match && (!check || check.state === 'failed') && (
          <button type="button" className="button" disabled={running} onClick={() => onCheck(view.id)}>
            Check on Pealim
          </button>
        )}
        {canAdd && (seed !== undefined || match !== null) && (
          <button type="button" className="button" disabled={adding !== null} onClick={() => onAdd(view)}>
            {adding === view.id ? 'Adding…' : 'Add to my words'}
          </button>
        )}
        {extra}
      </div>
      {addFailed === view.id && <AddFailure />}
    </div>
  );
}
