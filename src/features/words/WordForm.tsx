// Add or edit a word. With no `word` prop it adds a word for the active learner; with
// one it edits that word. Suggests root details when the Hebrew matches a seed word.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { useHebrewKeyboard } from '../../components/useHebrewKeyboard';
import { useToast } from '../../components/Toast';
import { useUnsavedGuard } from '../../components/useUnsavedGuard';
import { addWord, updateWord } from '../../data/db';
import { BINYANIM, binyanLabel, formatRoot, parseRoot } from '../../domain/roots';
import { findSeedWord } from '../../domain/seed';
import type { Binyan, Gender, PartOfSpeech, VerbForms, Word, WordInput } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import './words.css';

export const ROOT_ERROR = 'Root needs 3 or 4 Hebrew letters';
const HEBREW_ERROR = 'Enter the Hebrew word.';
const ENGLISH_ERROR = 'Enter the English meaning.';
const ANOTHER_GAP_MS = 500;
const SOURCE_PLACEHOLDER = 'e.g. Duolingo unit 3…';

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

/** True when the word has any "More details" field set (the part of speech does not count). */
function hasMoreDetails(word: Word | undefined): boolean {
  if (!word) return false;
  return Boolean(
    word.transliteration ||
    word.gender ||
    word.root ||
    word.binyan ||
    word.source ||
    word.tags.length > 0 ||
    word.notes,
  );
}

function sameState(a: FormState, b: FormState): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** "a noun", "an adjective": the part of speech as it reads in the hint. */
function posPhrase(pos: PartOfSpeech): string {
  const label = (PARTS_OF_SPEECH.find((p) => p.id === pos)?.label ?? pos).toLowerCase();
  if (pos === 'other') return label;
  return `${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label}`;
}

type FieldErrors = Partial<Record<'hebrew' | 'english', string>>;
type SaveMode = 'save' | 'another';

export interface WordFormProps {
  /** The word to edit; omit to add a new word. */
  word?: Word;
  /** Shown as a Cancel button when given (used by the edit view). */
  onCancel?: () => void;
  /** Called after an edit is saved, instead of going to the word's page. */
  onSaved?: () => void;
}

/** Scrolls at once, without animation, so that `el` has its top at `top` on the screen. */
function scrollActionsTo(el: HTMLElement, top: number) {
  const delta = el.getBoundingClientRect().top - top;
  if (Math.abs(delta) >= 1) window.scrollBy({ top: delta, behavior: 'instant' });
}

/**
 * Scrolls at once, and only when `el` is not fully in view: the element's scroll margin keeps it
 * clear of the toast at the top, the page's scroll padding clear of the bottom bar.
 */
function showOnScreen(el: HTMLElement) {
  const { top, bottom } = el.getBoundingClientRect();
  const covered = (style: CSSStyleDeclaration, name: string) => parseFloat(style.getPropertyValue(name)) || 0;
  const start = covered(getComputedStyle(el), 'scroll-margin-top');
  const end = window.innerHeight - covered(getComputedStyle(document.documentElement), 'scroll-padding-bottom');
  if (top < start || bottom > end) el.scrollIntoView?.({ block: 'center', behavior: 'instant' });
}

export function WordForm({ word, onCancel, onSaved }: WordFormProps = {}) {
  const { learner, refresh } = useAppState();
  const navigate = useNavigate();
  const toast = useToast();
  const id = useId();
  const [base, setBase] = useState<FormState>(() => initialState(word));
  const [state, setState] = useState<FormState>(base);
  const [rootTouched, setRootTouched] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState<SaveMode | null>(null);
  const [filled, setFilled] = useState<{ pos: string; root: string } | null>(null);
  const [moreOpen, setMoreOpen] = useState(() => hasMoreDetails(word));
  // Empty space that stands where the root-list box was, so the buttons stay under the
  // learner's thumb after "Save and add another"; it goes at the next typing.
  const [holdSpace, setHoldSpace] = useState(0);
  const [holdRound, setHoldRound] = useState(0);
  const holdFrom = useRef<number | null>(null);
  const settleAt = useRef<number | null>(null);
  const keepButtons = useRef(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);
  const lastAnotherAt = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const hebrewRef = useRef<HTMLInputElement>(null);
  const englishRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLInputElement>(null);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const rootBlurTimer = useRef<number | undefined>(undefined);
  const hebrewKeyboard = useHebrewKeyboard({
    fieldRef: hebrewRef,
    value: state.hebrew,
    onChange: (value) => set('hebrew', value),
    label: 'Hebrew',
  });
  const rootKeyboard = useHebrewKeyboard({
    fieldRef: rootRef,
    value: state.root,
    onChange: (value) => set('root', value),
    label: 'Root',
  });

  // Leaving the Root field counts only when focus has settled elsewhere. The keyboard's own blur and
  // refocus is not leaving, and neither is a pointer press on its button (Safari does not
  // focus a pressed button). That press is remembered for one press only. Tabbing to the keyboard
  // button still counts as leaving, as it always moved focus away.
  const pressOnKeyboard = useRef(false);
  const pressTimer = useRef<number | undefined>(undefined);
  function startPress() {
    pressOnKeyboard.current = true;
    window.clearTimeout(pressTimer.current);
  }
  useEffect(() => {
    // The click comes after mouseup, so the flag is cleared one tick later.
    const end = () => {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = window.setTimeout(() => {
        pressOnKeyboard.current = false;
      }, 0);
    };
    window.addEventListener('mouseup', end, true);
    return () => {
      window.removeEventListener('mouseup', end, true);
      window.clearTimeout(pressTimer.current);
      window.clearTimeout(rootBlurTimer.current);
    };
  }, []);
  function onRootBlur() {
    const pressed = pressOnKeyboard.current;
    window.clearTimeout(rootBlurTimer.current);
    rootBlurTimer.current = window.setTimeout(() => {
      if (pressed || document.activeElement === rootRef.current) return;
      setRootTouched(true);
    }, 0);
  }

  const dirty = !sameState(state, base);
  const { guard, allowNext } = useUnsavedGuard(dirty);

  // Editing opens in place of the word: put focus on the form's heading.
  const editing = word !== undefined;
  useEffect(() => {
    if (editing) headingRef.current?.focus();
  }, [editing]);

  // After the form was emptied, measure where the buttons went and fill the gap above them. When
  // the buttons are not kept, show the Hebrew box: WebKit drops the scroll of a focus() call that
  // comes before the form gets shorter.
  useLayoutEffect(() => {
    if (holdRound === 0) return;
    const before = holdFrom.current;
    holdFrom.current = null;
    if (before === null) {
      if (hebrewRef.current) showOnScreen(hebrewRef.current);
      return;
    }
    if (!actionsRef.current) return;
    const now = actionsRef.current.getBoundingClientRect().top;
    const space = Math.max(0, Math.round(before - now));
    if (space > 0) {
      settleAt.current = before;
      setHoldSpace(space);
    } else {
      scrollActionsTo(actionsRef.current, before);
    }
  }, [holdRound]);

  // On a scrolled page the browser may move the scroll position itself when the space appears.
  useLayoutEffect(() => {
    const before = settleAt.current;
    settleAt.current = null;
    if (before !== null && actionsRef.current) scrollActionsTo(actionsRef.current, before);
  }, [holdSpace]);

  // Keeping the buttons may have left the Hebrew box out of view: bring it back at the next typing.
  useLayoutEffect(() => {
    if (state.hebrew === '' || !keepButtons.current) return;
    keepButtons.current = false;
    if (hebrewRef.current) showOnScreen(hebrewRef.current);
  }, [state.hebrew]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setHoldSpace(0);
    setState((s) => ({ ...s, [key]: value }));
    if (key === 'hebrew' || key === 'english') {
      const field: 'hebrew' | 'english' = key;
      setFieldErrors((e) => (e[field] === undefined ? e : { ...e, [field]: undefined }));
    }
    if (key === 'hebrew' || key === 'root' || key === 'partOfSpeech') setFilled(null);
  };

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
    setFieldErrors((e) => ({ ...e, english: undefined }));
    setRootTouched(false);
    const pos = PARTS_OF_SPEECH.find((p) => p.id === sw.partOfSpeech)?.label ?? sw.partOfSpeech;
    setFilled({ pos, root: formatRoot(family.root) });
  }

  async function submit(mode: SaveMode) {
    if (savingRef.current) return;
    // A double tap on "Save and add another": the second tap must not submit the emptied form.
    if (mode === 'another' && Date.now() - lastAnotherAt.current < ANOTHER_GAP_MS) {
      hebrewRef.current?.focus({ preventScroll: true });
      if (!keepButtons.current && hebrewRef.current) showOnScreen(hebrewRef.current);
      return;
    }
    const errors: FieldErrors = {};
    if (state.hebrew.trim() === '') errors.hebrew = HEBREW_ERROR;
    if (state.english.trim() === '') errors.english = ENGLISH_ERROR;
    if (errors.hebrew || errors.english || rootInvalid) {
      setFieldErrors(errors);
      setSubmitError(null);
      if (rootInvalid) setRootTouched(true);
      if (errors.hebrew) hebrewRef.current?.focus();
      else if (errors.english) englishRef.current?.focus();
      else {
        if (detailsRef.current) detailsRef.current.open = true;
        setMoreOpen(true);
        rootRef.current?.focus();
      }
      return;
    }
    if (!learner && !word) return;
    setFieldErrors({});
    setSubmitError(null);
    // Where the buttons are when tapped: kept after "Save and add another", also when the root-list
    // box goes away (only with More details closed; open, the Hebrew box in view matters more).
    const heldFrom =
      mode === 'another' && !word && !moreOpen && actionsRef.current
        ? actionsRef.current.getBoundingClientRect().top
        : null;
    savingRef.current = true;
    setSaving(mode);
    const input = toInput(state, parsedRoot);
    try {
      if (word) await updateWord(word.id, input);
      else if (learner) await addWord(learner.id, compact(input));
    } catch (err) {
      savingRef.current = false;
      setSaving(null);
      setSubmitError(err instanceof Error ? err.message : 'Could not save the word.');
      return;
    }
    refresh();
    if (word) {
      toast.show('Saved changes');
      if (onSaved) onSaved();
      else {
        allowNext();
        navigate(`/words/${word.id}`);
      }
      return;
    }
    toast.show(
      <>
        Added <HebrewText text={input.hebrew} />
      </>,
    );
    if (mode === 'save') {
      allowNext();
      navigate('/');
      return;
    }
    keepButtons.current = heldFrom !== null;
    holdFrom.current = heldFrom;
    setHoldRound((n) => n + 1);
    const cleared: FormState = {
      ...initialState(undefined),
      source: state.source,
      tags: state.tags,
    };
    setBase(cleared);
    setState(cleared);
    setRootTouched(false);
    setFilled(null);
    lastAnotherAt.current = Date.now();
    savingRef.current = false;
    setSaving(null);
    // Scrolling Hebrew into view would move the buttons the held space is there to keep.
    hebrewRef.current?.focus(heldFrom !== null ? { preventScroll: true } : undefined);
  }

  const f = (name: string) => `${id}-${name}`;
  const savingLabel = (mode: SaveMode, label: string) => (saving === mode ? 'Saving…' : label);
  const showGenderNote = state.partOfSpeech === 'noun' && state.gender === '';

  return (
    <section className="word-form">
      {guard}
      <h1 tabIndex={-1} ref={headingRef}>
        {word ? 'Edit word' : 'Add word'}
      </h1>
      <form
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          void submit('save');
        }}
        noValidate
      >
        <div className="field">
          <div className="label-row">
            <label htmlFor={f('hebrew')}>Hebrew</label>
            <span className="required-mark">(required)</span>
          </div>
          <div className="kb-row">
            <input
              id={f('hebrew')}
              ref={hebrewRef}
              inputMode={hebrewKeyboard.inputMode}
              aria-label="Hebrew"
              className="he-input"
              dir="rtl"
              lang="he"
              required
              aria-required="true"
              autoComplete="off"
              aria-invalid={fieldErrors.hebrew !== undefined}
              aria-describedby={fieldErrors.hebrew ? f('hebrew-error') : undefined}
              value={state.hebrew}
              onChange={(e) => set('hebrew', e.target.value)}
            />
            {hebrewKeyboard.toggle}
          </div>
          {hebrewKeyboard.panel}
          {fieldErrors.hebrew && (
            <p id={f('hebrew-error')} className="error">
              {fieldErrors.hebrew}
            </p>
          )}
        </div>

        {seed && (
          <div className="seed-suggestion" role="status">
            <p>
              Found in the root list: <HebrewText text={formatRoot(seed.family.root)} />
            </p>
            <button type="button" onClick={applySeedDetails}>
              Use these details
            </button>
            {filled && (
              <p className="hint">
                Filled in: {filled.pos}, root <HebrewText text={filled.root} />
              </p>
            )}
          </div>
        )}

        {holdSpace > 0 && <div className="seed-space" aria-hidden="true" style={{ blockSize: holdSpace }} />}

        <div className="field">
          <div className="label-row">
            <label htmlFor={f('english')}>English</label>
            <span className="required-mark">(required)</span>
          </div>
          <input
            id={f('english')}
            ref={englishRef}
            aria-label="English"
            required
            aria-required="true"
            autoComplete="off"
            aria-invalid={fieldErrors.english !== undefined}
            aria-describedby={fieldErrors.english ? f('english-error') : undefined}
            value={state.english}
            onChange={(e) => set('english', e.target.value)}
          />
          {fieldErrors.english && (
            <p id={f('english-error')} className="error">
              {fieldErrors.english}
            </p>
          )}
        </div>

        {!word && (
          <p className="hint">
            Saved as {posPhrase(state.partOfSpeech)}. Open More details to change that
            {showGenderNote ? ' or to set the gender; stories need it.' : '.'}
          </p>
        )}

        <details
          ref={detailsRef}
          className="more-details"
          open={moreOpen}
          onToggle={(e) => {
            setMoreOpen(e.currentTarget.open);
            if (e.currentTarget.open) setHoldSpace(0);
          }}
        >
          <summary>More details</summary>
          <div className="more-details-body">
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
              <div className="kb-row">
                <input
                  id={f('root')}
                  ref={rootRef}
                  inputMode={rootKeyboard.inputMode}
                  aria-label="Root"
                  className="he-input"
                  dir="rtl"
                  lang="he"
                  autoComplete="off"
                  aria-invalid={showRootError}
                  aria-describedby={showRootError ? f('root-error') : undefined}
                  value={state.root}
                  onChange={(e) => set('root', e.target.value)}
                  onBlur={onRootBlur}
                />
                <span
                  className="kb-btn"
                  onMouseDown={(e) => {
                    startPress();
                    e.preventDefault();
                  }}
                >
                  {rootKeyboard.toggle}
                </span>
              </div>
              {rootKeyboard.panel}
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
                placeholder={SOURCE_PLACEHOLDER}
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
                placeholder="e.g. home, verbs…"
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
          </div>
        </details>

        {submitError && (
          <p className="error form-error" role="alert">
            {submitError}
          </p>
        )}

        <div className="actions" ref={actionsRef}>
          <button type="submit" className="primary" disabled={saving !== null}>
            {savingLabel('save', 'Save')}
          </button>
          {!word && (
            <button type="button" disabled={saving !== null} onClick={() => void submit('another')}>
              {savingLabel('another', 'Save and add another')}
            </button>
          )}
          {onCancel && (
            <button type="button" onClick={onCancel} disabled={saving !== null}>
              Cancel
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
