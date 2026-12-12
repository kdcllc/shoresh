// Import words: the learner pastes text (or picks a file), previews the parsed rows,
// and imports the chosen new rows in one transaction. Nothing is fetched; the text
// comes only from what the learner pastes, types or picks.

import { useState, type ChangeEvent, type ClipboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { planImport, saveImport, type PlannedRow } from '../../data/importWords';
import { MAX_IMPORT_ROWS, parseImport, type ImportFormat } from '../../domain/importParse';
import { formatRoot } from '../../domain/roots';
import type { PartOfSpeech } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import { htmlTableToTsv } from './clipboard';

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
  const { learner, refresh } = useAppState();
  const [text, setText] = useState('');
  const [sourceChoice, setSourceChoice] = useState<SourceChoice>('Pealim');
  const [sourceName, setSourceName] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [included, setIncluded] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const learnerId = learner?.id;
  // A preview belongs to the learner and the text it was planned for; switching
  // learner or changing the text hides it, so Import never saves rows from older text.
  const shown = preview !== null && preview.learnerId === learnerId && preview.text === text ? preview : null;
  const chosen = shown ? shown.rows.filter((row, i) => row.status === 'new' && included.has(i)) : [];

  function changeText(next: string) {
    setText(next);
    setPreview(null);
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
    setBusy(true);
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
      setBusy(false);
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

  async function onImport() {
    if (!shown || learnerId === undefined || chosen.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const source = sourceChoice === 'Other' ? sourceName : sourceChoice;
      const result = await saveImport(learnerId, chosen, source);
      setPreview(null);
      setIncluded(new Set());
      setAdded(result.added);
      refresh();
    } catch (err) {
      setError(`Could not import the words: ${errorText(err)}. No words were added.`);
    } finally {
      setBusy(false);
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
      <h1>Import words</h1>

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

      <div className="field">
        <label htmlFor="import-text">Paste words</label>
        <textarea
          id="import-text"
          dir="auto"
          rows={8}
          value={text}
          onChange={(e) => changeText(e.target.value)}
          onPaste={onPaste}
        />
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
        <button type="button" onClick={() => void onPreview()} disabled={busy || learnerId === undefined}>
          Preview
        </button>
      </div>

      {error !== null && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {added !== null && (
        <p className="notice" role="status">
          Added {wordsLabel(added)}. <Link to="/">Go to words</Link>
        </p>
      )}

      {shown && counts && (
        <div className="import-preview">
          <p className="import-format">Format: {FORMAT_LABEL[shown.format]}</p>
          <p className="count">
            {counts.new} new · {counts.duplicate} already have · {counts.problem} with problems
          </p>
          {shown.truncated && (
            <p className="notice">Showing the first {MAX_IMPORT_ROWS.toLocaleString('en-US')} rows.</p>
          )}

          {shown.rows.length > 0 && (
            <div className="import-table-wrap">
              <table className="import-table">
                <thead>
                  <tr>
                    <th scope="col">Include</th>
                    <th scope="col">Hebrew</th>
                    <th scope="col">English</th>
                    <th scope="col">Root</th>
                    <th scope="col">Part of speech</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.rows.map((row, i) => {
                    const root = row.input?.root ?? row.root;
                    const pos = row.input?.partOfSpeech ?? row.partOfSpeech;
                    return (
                      <tr key={i} className={`import-row import-${row.status}`}>
                        <td>
                          {row.status === 'new' && (
                            <input
                              type="checkbox"
                              aria-label={`Include ${row.english}`}
                              checked={included.has(i)}
                              onChange={(e) => toggle(i, e.target.checked)}
                            />
                          )}
                        </td>
                        <HebrewText as="td" text={row.hebrew} />
                        <td>{row.english}</td>
                        {root ? <HebrewText as="td" text={formatRoot(root)} /> : <td />}
                        <td>{pos ? POS_LABEL[pos] : ''}</td>
                        <td>{statusText(row)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="actions">
            <button
              type="button"
              className="primary"
              onClick={() => void onImport()}
              disabled={busy || chosen.length === 0}
            >
              Import {wordsLabel(chosen.length)}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
