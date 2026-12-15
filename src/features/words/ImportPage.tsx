// Import words, in two tabs. "Look up words" (PealimLookup.tsx) sends the words the learner
// types to Pealim through the API. "Paste or file": the learner pastes text (or picks a file),
// previews the parsed rows, and imports the chosen new rows in one transaction; that tab
// fetches nothing, and its text comes only from what the learner pastes, types or picks.

import { useLayoutEffect, useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { Icon } from '../../components/Icon';
import { TabPanel, Tabs } from '../../components/Tabs';
import { planImport, saveImport, type PlannedRow } from '../../data/importWords';
import { MAX_IMPORT_ROWS, parseImport, type ImportFormat } from '../../domain/importParse';
import { formatRoot } from '../../domain/roots';
import type { PartOfSpeech } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import { useBusy } from '../../state/appUpdate';
import { htmlTableToTsv } from './clipboard';
import { PealimLookup, useFocusFollow, usePealimLookup } from './PealimLookup';
import './import.css';

/** Largest file the screen reads: 1 MB. */
const MAX_FILE_BYTES = 1_048_576;

const FORMAT_LABEL: Readonly<Record<ImportFormat, string>> = {
  'pealim-table': 'Pealim dictionary table',
  'pealim-search': 'Pealim search results',
  csv: 'CSV file',
  tsv: 'Tab-separated file',
  lines: 'Word list',
};

const POS_LABEL: Readonly<Record<PartOfSpeech, string>> = {
  noun: 'Noun',
  verb: 'Verb',
  adjective: 'Adjective',
  adverb: 'Adverb',
  preposition: 'Preposition',
  pronoun: 'Pronoun',
  phrase: 'Phrase',
  other: 'Other',
};

type ImportTab = 'lookup' | 'paste';

const TABS: ReadonlyArray<{ id: ImportTab; label: string }> = [
  { id: 'lookup', label: 'Look up words' },
  { id: 'paste', label: 'Paste or file' },
];

type SourceChoice = 'Pealim' | 'Duolingo' | 'Other';

interface Preview {
  learnerId: string;
  /** The text the preview was parsed from. */
  text: string;
  format: ImportFormat;
  truncated: boolean;
  rows: PlannedRow[];
}

function wordsLabel(n: number): string {
  return n === 1 ? '1 word' : `${n.toLocaleString('en-US')} words`;
}

function errorText(err: unknown): string {
  return err instanceof Error && err.message !== '' ? err.message : String(err);
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsText(file);
  });
}

function statusText(row: PlannedRow): string {
  if (row.status === 'new') return 'New';
  if (row.status === 'duplicate') return 'Already have';
  return row.problem ?? 'Problem';
}

export function ImportPage() {
  const { learner, refresh, version } = useAppState();
  const [tab, setTab] = useState<ImportTab>('lookup');
  const focusPaste = useRef(false);
  const [text, setText] = useState('');
  const [sourceChoice, setSourceChoice] = useState<SourceChoice>('Pealim');
  const [sourceName, setSourceName] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [included, setIncluded] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<number | null>(null);
  const [busy, setBusy] = useState<'preview' | 'import' | null>(null);
  const [emptyError, setEmptyError] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const stepTwoRef = useRef<HTMLHeadingElement>(null);
  const importRef = useRef<HTMLButtonElement>(null);
  const reviewLinkRef = useRef<HTMLAnchorElement>(null);
  const lookupReviewLinkRef = useRef<HTMLAnchorElement>(null);

  const learnerId = learner?.id;
  // The lookup's typed words and results live here, so they survive a visit to the other tab.
  const lookup = usePealimLookup({ learnerId, version, refresh });
  const learnerRef = useRef(learnerId);
  // For Preview and Import only. The lookup tab has its own, so neither uses up the other's start.
  const { start, arrive } = useFocusFollow();

  // What the last import did belongs to the learner who did it; the pasted text stays.
  const [outcomeOf, setOutcomeOf] = useState(learnerId);
  if (outcomeOf !== learnerId) {
    setOutcomeOf(learnerId);
    setAdded(null);
    setError(null);
    setEmptyError(false);
  }
  useLayoutEffect(() => {
    learnerRef.current = learnerId;
  }, [learnerId]);
  // A preview belongs to the learner and the text it was planned for; switching
  // learner or changing the text hides it, so Import never saves rows from older text.
  const shown = preview !== null && preview.learnerId === learnerId && preview.text === text ? preview : null;
  const chosen = shown ? shown.rows.filter((row, i) => row.status === 'new' && included.has(i)) : [];
  // Pasted text, an open preview and a running save: an update waits until they are done.
  useBusy('import-text', text.trim() !== '' || shown !== null || busy !== null);

  // Focus moves once the element it belongs to exists: step 2 with a fresh preview,
  // the Start review link after importing. It stays where it is (and the page does not scroll)
  // if the learner used another control while the work ran. `arrive` answers once per start, so it
  // comes last in each condition.
  useLayoutEffect(() => {
    if (!shown || !arrive()) return;
    stepTwoRef.current?.focus({ preventScroll: true });
    stepTwoRef.current?.scrollIntoView?.({ block: 'start' });
  }, [shown, arrive]);

  // A failed save leaves the learner at the Import button, next to the message; a button
  // that was disabled while working may have lost focus.
  useLayoutEffect(() => {
    if (error !== null && shown && arrive()) importRef.current?.focus();
  }, [error, shown, arrive]);

  useLayoutEffect(() => {
    if (added !== null && arrive()) reviewLinkRef.current?.focus();
  }, [added, arrive]);

  // "Open Paste or file" on the lookup tab lands in the paste box.
  useLayoutEffect(() => {
    if (tab !== 'paste' || !focusPaste.current) return;
    focusPaste.current = false;
    textRef.current?.focus();
  }, [tab]);

  function changeText(next: string) {
    setText(next);
    setPreview(null);
    setEmptyError(false);
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const html = e.clipboardData.getData('text/html');
    if (!html) return;
    const tsv = htmlTableToTsv(html);
    if (tsv === null) return;
    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? start;
    changeText(text.slice(0, start) + tsv + text.slice(end));
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setAdded(null);
    setPreview(null);
    try {
      if (file.size > MAX_FILE_BYTES) {
        setError('That file is over 1 MB.');
        return;
      }
      const content = await readFileText(file);
      changeText(content);
      setError(null);
    } catch (err) {
      setError(`Could not read the file: ${errorText(err)}`);
    } finally {
      // Clear the input so choosing the same file again fires onChange.
      input.value = '';
    }
  }

  async function onPreview() {
    if (learnerId === undefined) return;
    if (text.trim() === '') {
      setEmptyError(true);
      setPreview(null);
      textRef.current?.focus();
      return;
    }
    setBusy('preview');
    setError(null);
    setAdded(null);
    try {
      const parsed = parseImport(text);
      const rows = await planImport(learnerId, parsed.rows);
      const newRows = new Set<number>();
      rows.forEach((row, i) => {
        if (row.status === 'new') newRows.add(i);
      });
      setPreview({ learnerId, text, format: parsed.format, truncated: parsed.truncated, rows });
      setIncluded(newRows);
    } catch (err) {
      setPreview(null);
      setError(`Could not preview these words: ${errorText(err)}`);
    } finally {
      setBusy(null);
    }
  }

  function toggle(index: number, checked: boolean) {
    setIncluded((prev) => {
      const next = new Set(prev);
      if (checked) next.add(index);
      else next.delete(index);
      return next;
    });
  }

  function includeAll() {
    if (!shown) return;
    const all = new Set<number>();
    shown.rows.forEach((row, i) => {
      if (row.status === 'new') all.add(i);
    });
    setIncluded(all);
  }

  async function onImport() {
    if (!shown || learnerId === undefined || chosen.length === 0) return;
    setBusy('import');
    setError(null);
    try {
      const source = sourceChoice === 'Other' ? sourceName : sourceChoice;
      const result = await saveImport(learnerId, chosen, source);
      refresh();
      setPreview(null);
      setIncluded(new Set());
      if (learnerRef.current !== learnerId) return;
      // The words are saved; leaving them in the box invites a second import.
      setText('');
      setAdded(result.added);
    } catch (err) {
      if (learnerRef.current !== learnerId) return;
      setError(`Could not import the words: ${errorText(err)}. No words were added.`);
    } finally {
      setBusy(null);
    }
  }

  const counts = shown
    ? {
        new: shown.rows.filter((r) => r.status === 'new').length,
        duplicate: shown.rows.filter((r) => r.status === 'duplicate').length,
        problem: shown.rows.filter((r) => r.status === 'problem').length,
      }
    : null;

  return (
    <section className="import-page">
      <Link to="/" className="back-link">
        <Icon name="back" size={18} />
        Back to words
      </Link>
      <h1>Import words</h1>

      <Tabs label="Import words" idBase="import" tabs={TABS} active={tab} onChange={setTab} />

      <TabPanel idBase="import" id="lookup" active={tab === 'lookup'}>
        <PealimLookup
          lookup={lookup}
          openPaste={() => {
            focusPaste.current = true;
            setTab('paste');
          }}
          learnerReady={learnerId !== undefined}
          addedLinkRef={lookupReviewLinkRef}
        />
      </TabPanel>

      <TabPanel idBase="import" id="paste" active={tab === 'paste'}>
      <div className="import-step">
        <h2>Add your list</h2>

        <details className="import-details">
          <summary>What can I paste?</summary>
          <ul className="import-help">
            <li>
              <strong>Pealim dictionary table:</strong> select the whole table on the dictionary page, from the Word
              heading to the last row, copy it and paste it below.
            </li>
            <li>
              <strong>Pealim search results:</strong> select the results on the search page, copy them and paste them
              below.
            </li>
            <li>
              <strong>Duolingo word list:</strong> type or paste one word per line as <code>hebrew - english</code>.
            </li>
            <li>
              <strong>CSV file:</strong> the first row names the columns, for example{' '}
              <code>Hebrew,English,Root,Part of speech</code>.
            </li>
          </ul>
        </details>

        <div className="field">
          <label htmlFor="import-text">Paste words</label>
          <textarea
            id="import-text"
            ref={textRef}
            dir="auto"
            rows={8}
            value={text}
            aria-invalid={emptyError || undefined}
            aria-describedby={emptyError ? 'import-text-error' : undefined}
            onChange={(e) => changeText(e.target.value)}
            onPaste={onPaste}
          />
          {emptyError && (
            <p id="import-text-error" className="error" role="alert">
              Paste some words or choose a file first.
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor="import-file">Or choose a file</label>
          <input id="import-file" type="file" accept=".csv,.tsv,.txt" onChange={(e) => void onFile(e)} />
        </div>

        <div className="field">
          <label htmlFor="import-source">Source</label>
          <select
            id="import-source"
            value={sourceChoice}
            onChange={(e) => setSourceChoice(e.target.value as SourceChoice)}
          >
            <option value="Pealim">Pealim</option>
            <option value="Duolingo">Duolingo</option>
            <option value="Other">Other</option>
          </select>
        </div>

        {sourceChoice === 'Other' && (
          <div className="field">
            <label htmlFor="import-source-name">Source name</label>
            <input
              id="import-source-name"
              type="text"
              dir="auto"
              value={sourceName}
              onChange={(e) => setSourceName(e.target.value)}
            />
          </div>
        )}

        <div className="actions">
          <button
            type="button"
            className={shown ? undefined : 'primary'}
            onClick={() => {
              start();
              void onPreview();
            }}
            disabled={busy !== null || learnerId === undefined}
          >
            {busy === 'preview' ? 'Reading…' : 'Preview'}
          </button>
        </div>
      </div>

      {error !== null && !shown && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {added !== null && (
        <p className="notice import-done" role="status">
          Added {wordsLabel(added)}. <Link to="/">Go to words</Link>{' '}
          <Link to="/review" ref={reviewLinkRef}>
            Start review
          </Link>
        </p>
      )}

      {shown && counts && (
        <section className="import-preview import-step" aria-labelledby="import-step-two">
          <h2 id="import-step-two" ref={stepTwoRef} tabIndex={-1}>
            Check the words
          </h2>
          <p className="import-format">Format: {FORMAT_LABEL[shown.format]}</p>
          <p className="count">
            {counts.new} new · {counts.duplicate} already have · {counts.problem} with problems
          </p>
          {shown.truncated && (
            <p className="notice">Showing the first {MAX_IMPORT_ROWS.toLocaleString('en-US')} rows.</p>
          )}

          {counts.new > 0 && (
            <div className="actions import-bulk">
              <button type="button" onClick={includeAll} disabled={busy !== null}>
                Include all
              </button>
              <button type="button" onClick={() => setIncluded(new Set())} disabled={busy !== null}>
                Include none
              </button>
            </div>
          )}

          {shown.rows.length > 0 && (
            <table className="import-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">Include</th>
                  <th scope="col" role="columnheader">Hebrew</th>
                  <th scope="col" role="columnheader">English</th>
                  <th scope="col" role="columnheader">Root</th>
                  <th scope="col" role="columnheader">Part of speech</th>
                  <th scope="col" role="columnheader">Status</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {shown.rows.map((row, i) => {
                  const root = row.input?.root ?? row.root;
                  const pos = row.input?.partOfSpeech ?? row.partOfSpeech;
                  return (
                    <tr key={i} role="row" className={`import-row import-${row.status}`}>
                      <td data-label="Include" role="cell">
                        {row.status === 'new' && (
                          <label className="import-include">
                            <span id={`import-include-${i}`} hidden>
                              Include {row.english}
                            </span>
                            <input
                              type="checkbox"
                              aria-labelledby={`import-include-${i}`}
                              checked={included.has(i)}
                              onChange={(e) => toggle(i, e.target.checked)}
                            />
                          </label>
                        )}
                      </td>
                      <td data-label="Hebrew" role="cell">
                        <HebrewText text={row.hebrew} />
                      </td>
                      <td data-label="English" role="cell">
                        {row.english}
                      </td>
                      <td data-label="Root" role="cell">
                        {root ? <HebrewText text={formatRoot(root)} /> : null}
                      </td>
                      <td data-label="Part of speech" role="cell">
                        {pos ? POS_LABEL[pos] : ''}
                      </td>
                      <td data-label="Status" role="cell">
                        {statusText(row)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          <div className="import-submit">
            {error !== null && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button
              ref={importRef}
              type="button"
              className="primary"
              onClick={() => {
                start();
                void onImport();
              }}
              disabled={busy !== null || chosen.length === 0}
            >
              {busy === 'import' ? 'Importing…' : `Import ${wordsLabel(chosen.length)}`}
            </button>
          </div>
        </section>
      )}
      </TabPanel>
      {lookup.guard}
    </section>
  );
}
