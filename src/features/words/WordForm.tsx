// Add or edit a word. With no `word` prop it adds a word for the active learner; with
// one it edits that word. Suggests root details when the Hebrew matches a seed word.

import { useId, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { addWord, updateWord } from '../../data/db';
import { BINYANIM, binyanLabel, formatRoot, parseRoot } from '../../domain/roots';
import { findSeedWord } from '../../domain/seed';
import type { Binyan, Gender, PartOfSpeech, VerbForms, Word, WordInput } from '../../domain/types';
import { useAppState } from '../../state/AppState';

export const ROOT_ERROR = 'Root needs 3 or 4 Hebrew letters';

const PARTS_OF_SPEECH: ReadonlyArray<{ id: PartOfSpeech; label: string }> = [
  { id: 'noun', label: 'Noun' },
  { id: 'verb', label: 'Verb' },
  { id: 'adjective', label: 'Adjective' },
  { id: 'adverb', label: 'Adverb' },
  { id: 'preposition', label: 'Preposition' },
  { id: 'pronoun', label: 'Pronoun' },
  { id: 'phrase', label: 'Phrase' },
  { id: 'other', label: 'Other' },
];

interface FormState {
  hebrew: string;
  transliteration: string;
  english: string;
  partOfSpeech: PartOfSpeech;
  gender: Gender | '';
  root: string;
  binyan: Binyan | '';
  source: string;
  tags: string;
  notes: string;
  pattern?: string;
  forms?: VerbForms;
  englishPresent3s?: string;
}

function initialState(word: Word | undefined): FormState {
  return {
    hebrew: word?.hebrew ?? '',
    transliteration: word?.transliteration ?? '',
    english: word?.english ?? '',
    partOfSpeech: word?.partOfSpeech ?? 'noun',
    gender: word?.gender ?? '',
    root: word?.root ? formatRoot(word.root) : '',
    binyan: word?.binyan ?? '',
    source: word?.source ?? '',
    tags: word?.tags.join(', ') ?? '',
    notes: word?.notes ?? '',
    pattern: word?.pattern,
    forms: word?.forms,
    englishPresent3s: word?.englishPresent3s,
  };
}

function optional(s: string): string | undefined {
  const t = s.trim();
  return t === '' ? undefined : t;
}

/** Builds the word fields; optional fields that are empty are `undefined` (cleared on edit). */
function toInput(s: FormState, root: string | null): WordInput {
  return {
    hebrew: s.hebrew.trim(),
    transliteration: optional(s.transliteration),
    english: s.english.trim(),
    partOfSpeech: s.partOfSpeech,
    gender: s.partOfSpeech === 'noun' && s.gender !== '' ? s.gender : undefined,
    root: root ?? undefined,
    binyan: s.partOfSpeech === 'verb' && s.binyan !== '' ? s.binyan : undefined,
    pattern: s.pattern,
    forms: s.forms,
    englishPresent3s: s.englishPresent3s,
    source: optional(s.source),
    notes: optional(s.notes),
    tags: s.tags
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t !== ''),
  };
}

/** Drops `undefined` fields so a new row stores only what was given. */
function compact(input: WordInput): WordInput {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as WordInput;
}

export interface WordFormProps {
  /** The word to edit; omit to add a new word. */
  word?: Word;
  /** Shown as a Cancel button when given (used by the edit view). */
  onCancel?: () => void;
}

export function WordForm({ word, onCancel }: WordFormProps = {}) {
  const { learner, refresh } = useAppState();
  const navigate = useNavigate();
  const id = useId();
  const [state, setState] = useState<FormState>(() => initialState(word));
  const [rootTouched, setRootTouched] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setState((s) => ({ ...s, [key]: value }));

  const parsedRoot = state.root.trim() === '' ? null : parseRoot(state.root);
  const rootInvalid = state.root.trim() !== '' && parsedRoot === null;
  const showRootError = rootInvalid && rootTouched;

  const seed = useMemo(
    () => (state.hebrew.trim() === '' ? undefined : findSeedWord(state.hebrew, state.partOfSpeech)),
    [state.hebrew, state.partOfSpeech],
  );

  function applySeedDetails() {
    if (!seed) return;
    const { family, word: sw } = seed;
    setState((s) => ({
      ...s,
      root: formatRoot(family.root),
      partOfSpeech: sw.partOfSpeech,
      gender: sw.gender ?? '',
      binyan: sw.binyan ?? '',
      pattern: sw.pattern,
      forms: sw.forms,
      englishPresent3s: sw.englishPresent3s,
      transliteration: s.transliteration.trim() === '' ? sw.transliteration : s.transliteration,
      english: s.english.trim() === '' ? sw.english : s.english,
    }));
    setRootTouched(false);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (state.hebrew.trim() === '' || state.english.trim() === '') {
      setSubmitError('Hebrew and English are required.');
      return;
    }
    if (rootInvalid) {
      setRootTouched(true);
      setSubmitError(null);
      return;
    }
    if (!learner && !word) return;
    setSubmitError(null);
    setSaving(true);
    const input = toInput(state, parsedRoot);
    try {
      if (word) await updateWord(word.id, input);
      else if (learner) await addWord(learner.id, compact(input));
      refresh();
      navigate('/');
    } catch (err) {
      setSaving(false);
      setSubmitError(err instanceof Error ? err.message : 'Could not save the word.');
    }
  }

  const f = (name: string) => `${id}-${name}`;

  return (
    <section className="word-form">
      <h1>{word ? 'Edit word' : 'Add word'}</h1>
      <form onSubmit={(e) => void onSubmit(e)} noValidate>
        <div className="field">
          <label htmlFor={f('hebrew')}>Hebrew</label>
          <input
            id={f('hebrew')}
            aria-label="Hebrew"
            className="he-input"
            dir="rtl"
            lang="he"
            required
            aria-required="true"
            autoComplete="off"
            value={state.hebrew}
            onChange={(e) => set('hebrew', e.target.value)}
          />
        </div>

        {seed && (
          <div className="seed-suggestion" role="status">
            <p>
              Found in the root list: <HebrewText text={formatRoot(seed.family.root)} />
            </p>
            <button type="button" onClick={applySeedDetails}>
              Use these details
            </button>
          </div>
        )}

        <div className="field">
          <label htmlFor={f('translit')}>Transliteration</label>
          <input
            id={f('translit')}
            aria-label="Transliteration"
            autoComplete="off"
            value={state.transliteration}
            onChange={(e) => set('transliteration', e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={f('english')}>English</label>
          <input
            id={f('english')}
            aria-label="English"
            required
            aria-required="true"
            autoComplete="off"
            value={state.english}
            onChange={(e) => set('english', e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={f('pos')}>Part of speech</label>
          <select
            id={f('pos')}
            aria-label="Part of speech"
            value={state.partOfSpeech}
            onChange={(e) => set('partOfSpeech', e.target.value as PartOfSpeech)}
          >
            {PARTS_OF_SPEECH.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        {state.partOfSpeech === 'noun' && (
          <div className="field">
            <label htmlFor={f('gender')}>Gender</label>
            <select
              id={f('gender')}
              aria-label="Gender"
              value={state.gender}
              onChange={(e) => set('gender', e.target.value as Gender | '')}
            >
              <option value="">Not set</option>
              <option value="masculine">Masculine</option>
              <option value="feminine">Feminine</option>
            </select>
          </div>
        )}

        <div className="field">
          <label htmlFor={f('root')}>Root</label>
          <input
            id={f('root')}
            aria-label="Root"
            className="he-input"
            dir="rtl"
            lang="he"
            autoComplete="off"
            aria-invalid={showRootError}
            aria-describedby={showRootError ? f('root-error') : undefined}
            value={state.root}
            onChange={(e) => set('root', e.target.value)}
            onBlur={() => setRootTouched(true)}
          />
          {showRootError && (
            <p id={f('root-error')} className="error" role="alert">
              {ROOT_ERROR}
            </p>
          )}
        </div>

        {state.partOfSpeech === 'verb' && (
          <div className="field">
            <label htmlFor={f('binyan')}>Binyan</label>
            <select
              id={f('binyan')}
              aria-label="Binyan"
              value={state.binyan}
              onChange={(e) => set('binyan', e.target.value as Binyan | '')}
            >
              <option value="">Not set</option>
              {BINYANIM.map((b) => (
                <option key={b.id} value={b.id}>
                  {binyanLabel(b.id)}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="field">
          <label htmlFor={f('source')}>Source</label>
          <input
            id={f('source')}
            aria-label="Source"
            dir="auto"
            autoComplete="off"
            placeholder="e.g. Duolingo unit 3"
            value={state.source}
            onChange={(e) => set('source', e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={f('tags')}>Tags</label>
          <input
            id={f('tags')}
            aria-label="Tags"
            dir="auto"
            autoComplete="off"
            placeholder="comma separated"
            value={state.tags}
            onChange={(e) => set('tags', e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={f('notes')}>Notes</label>
          <textarea
            id={f('notes')}
            aria-label="Notes"
            dir="auto"
            rows={3}
            value={state.notes}
            onChange={(e) => set('notes', e.target.value)}
          />
        </div>

        {submitError && (
          <p className="error" role="alert">
            {submitError}
          </p>
        )}

        <div className="actions">
          <button type="submit" className="primary" disabled={saving}>
            Save
          </button>
          {onCancel && (
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
