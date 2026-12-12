// Settings: niqqud display, learner profiles, and JSON export/import of a learner's words.

import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { exportLearner, importLearner } from '../../data/exportImport';
import type { Learner } from '../../domain/types';
import { useAppState } from '../../state/AppState';

const NOT_SHORESH = 'Not a Shoresh export file';

/** Local date as yyyy-mm-dd. */
function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Characters that no file system accepts in a file name are replaced with "-". */
function fileSafe(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|]/g, '-').trim();
  return safe === '' ? 'learner' : safe;
}

function exportFileName(learnerName: string, now: Date): string {
  return `shoresh-${fileSafe(learnerName)}-${localDate(now)}.json`;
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

function LearnerRow({ learner, active }: { learner: Learner; active: boolean }) {
  const { renameLearner } = useAppState();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(learner.name);

  async function onSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (name.trim() === '') return;
    await renameLearner(learner.id, name);
    setEditing(false);
  }

  if (editing) {
    return (
      <li className="learner-row">
        <form onSubmit={(e) => void onSave(e)} className="inline-form">
          <label htmlFor={`rename-${learner.id}`} className="visually-hidden">
            New name for {learner.name}
          </label>
          <input
            id={`rename-${learner.id}`}
            aria-label={`New name for ${learner.name}`}
            dir="auto"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="primary">
            Save name
          </button>
          <button
            type="button"
            onClick={() => {
              setName(learner.name);
              setEditing(false);
            }}
          >
            Cancel
          </button>
        </form>
      </li>
    );
  }

  return (
    <li className="learner-row">
      <bdi>{learner.name}</bdi>
      {active && <span className="badge">active</span>}
      <button
        type="button"
        aria-label={`Rename ${learner.name}`}
        onClick={() => {
          setName(learner.name);
          setEditing(true);
        }}
      >
        Rename
      </button>
    </li>
  );
}

export function SettingsPage() {
  const { learner, learners, addLearner, showNiqqud, setShowNiqqud, refresh } = useAppState();
  const [newName, setNewName] = useState('');
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: ReactNode } | null>(null);

  async function onAddLearner(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (newName.trim() === '') return;
    const added = await addLearner(newName);
    setNewName('');
    setMessage({
      kind: 'ok',
      text: (
        <>
          Added learner <bdi>{added.name}</bdi>.
        </>
      ),
    });
  }

  async function onExport() {
    if (!learner) return;
    try {
      const file = await exportLearner(learner.id);
      const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = exportFileName(learner.name, new Date());
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Revoke later: revoking right after click() can cancel the download in some browsers.
      setTimeout(() => URL.revokeObjectURL(url), 0);
      setMessage({ kind: 'ok', text: `Exported ${file.words.length} words.` });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Export failed' });
    }
  }

  async function onImport(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const text = await readFileText(file);
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error(NOT_SHORESH);
      }
      const result = await importLearner(data);
      refresh();
      setMessage({
        kind: 'ok',
        text: (
          <>
            Imported <bdi>{result.learner.name}</bdi>: {result.words} words, {result.reviews} reviews, {result.stories}{' '}
            stories.
          </>
        ),
      });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Import failed' });
    } finally {
      input.value = '';
    }
  }

  return (
    <section className="settings-page">
      <h1>Settings</h1>

      <section aria-labelledby="settings-display">
        <h2 id="settings-display">Display</h2>
        <div className="check-field">
          <input
            id="show-niqqud"
            type="checkbox"
            aria-label="Show niqqud"
            checked={showNiqqud}
            onChange={(e) => void setShowNiqqud(e.target.checked)}
          />
          <label htmlFor="show-niqqud">Show niqqud</label>
        </div>
      </section>

      <section aria-labelledby="settings-learners">
        <h2 id="settings-learners">Learners</h2>
        <ul className="learner-list">
          {learners.map((l) => (
            <LearnerRow key={l.id} learner={l} active={l.id === learner?.id} />
          ))}
        </ul>
        <form onSubmit={(e) => void onAddLearner(e)} className="inline-form">
          <label htmlFor="new-learner">New learner name</label>
          <input
            id="new-learner"
            aria-label="New learner name"
            dir="auto"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button type="submit">Add learner</button>
        </form>
      </section>

      <section aria-labelledby="settings-data">
        <h2 id="settings-data">Your data</h2>
        <p>Export saves the active learner&apos;s words, reviews and stories as a file you can import on another device.</p>
        <div className="actions">
          <button type="button" className="primary" onClick={() => void onExport()} disabled={!learner}>
            Export my words
          </button>
        </div>
        <div className="field">
          <label htmlFor="import-file">Import</label>
          <input
            id="import-file"
            type="file"
            aria-label="Import"
            accept="application/json,.json"
            onChange={(e) => void onImport(e)}
          />
        </div>
        {message && (
          <p className={message.kind === 'error' ? 'error' : 'notice'} role={message.kind === 'error' ? 'alert' : 'status'}>
            {message.text}
          </p>
        )}
      </section>
    </section>
  );
}
