// Settings: theme, niqqud display, learner profiles, and JSON export/import of a learner's words.

import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { exportLearner, importLearner } from '../../data/exportImport';
import type { Learner } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import { getThemeChoice, setThemeChoice, type ThemeChoice } from '../../state/theme';
import { useBusy } from '../../state/appUpdate';
import { download, fileSafe, localDate } from '../../state/AccountState';
import { AccountSection } from '../account/AccountSection';
import { AdminLink } from '../admin/AdminLink';
import { OwnerView } from '../welcome/OwnerView';
import { UsageRecording } from '../welcome/UsageRecording';
import { AboutSection } from './AboutSection';
import './settings.css';

const NOT_SHORESH = 'Not a Shoresh export file';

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

const NAME_ERROR = 'Enter a name.';

type Message = {
  kind: 'ok' | 'error';
  text: ReactNode;
  /** False when the message sits far from what the learner is working on: scrolling to it would lose their place. */
  scroll?: boolean;
};

function MessageLine({ message }: { message: Message | null }) {
  const ref = useRef<HTMLParagraphElement>(null);
  // It shows below the button, often behind the bottom bar on a phone: bring it into view.
  useEffect(() => {
    if (message && message.scroll !== false) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [message]);
  if (!message) return null;
  return (
    <p ref={ref} className={message.kind === 'error' ? 'error' : 'notice'} role={message.kind === 'error' ? 'alert' : 'status'}>
      {message.text}
    </p>
  );
}

/** Shown directly under a name box; scrolls its form, buttons included, clear of the bottom bar. */
function NameError({ id }: { id: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    ref.current?.closest('form')?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  return (
    <p ref={ref} id={id} className="error">
      {NAME_ERROR}
    </p>
  );
}

/** Offered after importing a learner who is not the active one; gone once they are. */
function SwitchTo({ target, onSwitch }: { target: Learner; onSwitch: (target: Learner) => void }) {
  const { learner, learners } = useAppState();
  const ref = useRef<HTMLButtonElement>(null);
  // A new learner's row appears above after the message was scrolled to and pushes it down: bring it back into view.
  const listed = learners.some((l) => l.id === target.id);
  useEffect(() => {
    if (listed) ref.current?.closest('[role="status"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [listed]);
  if (learner?.id === target.id) return null;
  return (
    <button ref={ref} type="button" className="switch-to" onClick={() => onSwitch(target)}>
      Switch to <bdi>{target.name}</bdi>
    </button>
  );
}

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function LearnerRow({
  learner,
  active,
  onMessage,
}: {
  learner: Learner;
  active: boolean;
  onMessage: (message: Message | null) => void;
}) {
  const { renameLearner } = useAppState();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(learner.name);
  const [error, setError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useBusy('rename', editing && name !== learner.name);
  const renameRef = useRef<HTMLButtonElement>(null);
  // What to focus after the next render: the name box (opening) or the Rename button (closing).
  const focusNext = useRef<'input' | 'rename' | null>(null);

  useLayoutEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    (target === 'input' ? inputRef.current : renameRef.current)?.focus();
    // Opening: the buttons under the name box must not stay behind the bottom bar.
    if (target === 'input') inputRef.current?.form?.scrollIntoView?.({ block: 'nearest' });
  });

  async function onSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onMessage(null);
    if (name.trim() === '') {
      setError(true);
      inputRef.current?.focus();
      return;
    }
    await renameLearner(learner.id, name);
    focusNext.current = 'rename';
    setError(false);
    setEditing(false);
    // The message sits below the add form, far from this row: the row, not the message, stays in view.
    onMessage({
      kind: 'ok',
      scroll: false,
      text: (
        <>
          Renamed to <bdi>{name.trim()}</bdi>.
        </>
      ),
    });
  }

  if (editing) {
    const errorId = `rename-error-${learner.id}`;
    return (
      <li className="learner-row">
        <form onSubmit={(e) => void onSave(e)} className="inline-form" noValidate>
          <label htmlFor={`rename-${learner.id}`} className="visually-hidden">
            New name for {learner.name}
          </label>
          <div className="name-field">
            <input
              ref={inputRef}
              id={`rename-${learner.id}`}
              aria-invalid={error || undefined}
              aria-describedby={error ? errorId : undefined}
              dir="auto"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(false);
              }}
            />
            {error && <NameError id={errorId} />}
          </div>
          <button type="submit" className="primary">
            Save name
          </button>
          <button
            type="button"
            onClick={() => {
              onMessage(null);
              setName(learner.name);
              setError(false);
              focusNext.current = 'rename';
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
      <span className="learner-name">
        <bdi id={`learner-name-${learner.id}`}>{learner.name}</bdi>
        {active && <span className="badge">active</span>}
      </span>
      <button
        ref={renameRef}
        id={`rename-button-${learner.id}`}
        type="button"
        aria-labelledby={`rename-button-${learner.id} learner-name-${learner.id}`}
        onClick={() => {
          onMessage(null);
          setName(learner.name);
          focusNext.current = 'input';
          setEditing(true);
        }}
      >
        Rename
      </button>
    </li>
  );
}

export function SettingsPage() {
  const { learner, learners, addLearner, switchLearner, showNiqqud, setShowNiqqud, refresh } = useAppState();
  const [theme, setTheme] = useState<ThemeChoice>(getThemeChoice);
  const [newName, setNewName] = useState('');
  const [nameError, setNameError] = useState(false);
  const [learnerMessage, setLearnerMessage] = useState<Message | null>(null);
  const [dataMessage, setDataMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const newNameRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const adding = useRef(false);
  useBusy('new-learner', newName !== '');

  // A control loses focus when it is disabled: the one that started the work gets it back.
  const refocus = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (busy) return;
    if (document.activeElement === document.body) refocus.current?.focus({ preventScroll: true });
    refocus.current = null;
  }, [busy]);

  function onTheme(choice: ThemeChoice) {
    setTheme(choice);
    setThemeChoice(choice);
  }

  async function onAddLearner(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (adding.current) return;
    if (newName.trim() === '') {
      setNameError(true);
      setLearnerMessage(null);
      newNameRef.current?.focus();
      return;
    }
    setLearnerMessage(null);
    adding.current = true;
    let added: Learner;
    try {
      added = await addLearner(newName);
    } finally {
      adding.current = false;
    }
    setNewName('');
    setNameError(false);
    setLearnerMessage({
      kind: 'ok',
      text: (
        <>
          Added learner <bdi>{added.name}</bdi>.
        </>
      ),
    });
  }

  async function onExport(button: HTMLButtonElement) {
    if (!learner || busy) return;
    refocus.current = button;
    setBusy(true);
    try {
      const file = await exportLearner(learner.id);
      download(JSON.stringify(file, null, 2), exportFileName(learner.name, new Date()));
      setDataMessage({ kind: 'ok', text: `Exported ${file.words.length} words.` });
    } catch (err) {
      setDataMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Export failed' });
    } finally {
      setBusy(false);
    }
  }

  async function onSwitchTo(target: Learner) {
    // The button is about to go away: keep focus in this group first.
    importRef.current?.focus({ preventScroll: true });
    await switchLearner(target.id);
    setDataMessage({
      kind: 'ok',
      text: (
        <>
          Switched to <bdi>{target.name}</bdi>.
        </>
      ),
    });
  }

  async function onImport(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    refocus.current = input;
    setBusy(true);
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
      setDataMessage({
        kind: 'ok',
        text: (
          <>
            Imported <bdi>{result.learner.name}</bdi>: {result.words} words, {result.reviews} reviews, {result.stories}{' '}
            stories.{' '}
            <SwitchTo target={result.learner} onSwitch={(t) => void onSwitchTo(t)} />
          </>
        ),
      });
    } catch (err) {
      setDataMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Import failed' });
    } finally {
      input.value = '';
      setBusy(false);
    }
  }

  return (
    <section className="settings-page">
      <div className="page-head">
        <h1>Settings</h1>
      </div>

      <section className="card settings-card" aria-labelledby="settings-appearance">
        <h2 id="settings-appearance">Appearance</h2>
        <div role="radiogroup" aria-label="Theme" className="theme-options">
          {THEMES.map((t) => (
            <label key={t.value} className="check-field">
              <input
                type="radio"
                name="theme"
                value={t.value}
                checked={theme === t.value}
                onChange={() => onTheme(t.value)}
              />
              {t.label}
            </label>
          ))}
        </div>
        <p className="hint">System follows your device&apos;s light or dark setting.</p>
      </section>

      <section className="card settings-card" aria-labelledby="settings-hebrew">
        <h2 id="settings-hebrew">Hebrew</h2>
        <label className="check-field">
          <input
            id="show-niqqud"
            type="checkbox"
            checked={showNiqqud}
            onChange={(e) => void setShowNiqqud(e.target.checked)}
          />
          Show niqqud
        </label>
        <p className="hint">Niqqud are the vowel marks under and over the letters.</p>
        <p className="settings-sample">
          <span className="hint">Sample:</span> <HebrewText text="שָׁלוֹם" className="sample-word" />
        </p>
      </section>

      <section className="card settings-card" aria-labelledby="settings-learners">
        <h2 id="settings-learners">Learners</h2>
        <ul className="learner-list">
          {learners.map((l) => (
            <LearnerRow key={l.id} learner={l} active={l.id === learner?.id} onMessage={setLearnerMessage} />
          ))}
        </ul>
        <form onSubmit={(e) => void onAddLearner(e)} className="inline-form" noValidate>
          <label htmlFor="new-learner">New learner name</label>
          <div className="name-field">
            <input
              ref={newNameRef}
              id="new-learner"
              aria-label="New learner name"
              aria-invalid={nameError || undefined}
              aria-describedby={nameError ? 'new-learner-error' : undefined}
              dir="auto"
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                setNameError(false);
              }}
            />
            {nameError && <NameError id="new-learner-error" />}
          </div>
          <button type="submit">Add learner</button>
        </form>
        <MessageLine message={learnerMessage} />
      </section>

      <section className="card settings-card" aria-labelledby="settings-data">
        <h2 id="settings-data">Your data</h2>
        <p>Export saves the active learner&apos;s words, reviews and stories as a file you can keep or move to another device.</p>
        <p>
          Import adds the learner, words, reviews and stories in a file to this device, or replaces the ones already here. A file holds one
          learner.
        </p>
        <div className="actions">
          <button type="button" className="primary" onClick={(e) => void onExport(e.currentTarget)} disabled={!learner || busy}>
            Export my words
          </button>
        </div>
        <div className="field">
          <label htmlFor="import-file">Import</label>
          <input
            ref={importRef}
            id="import-file"
            type="file"
            aria-label="Import"
            accept="application/json,.json"
            disabled={busy}
            onChange={(e) => void onImport(e)}
          />
        </div>
        <MessageLine message={dataMessage} />
      </section>

      <section className="card settings-card" aria-labelledby="settings-guide">
        <h2 id="settings-guide">Guide</h2>
        <p>Six short steps on adding words, review, roots, building words, stories and using Shoresh offline.</p>
        <div className="actions">
          <Link to="/guide" className="button">
            Open the guide
          </Link>
          <Link to="/help" className="button">
            Open Help
          </Link>
        </div>
      </section>

      <section className="card settings-card" aria-labelledby="settings-usage">
        <h2 id="settings-usage">Usage recording</h2>
        <UsageRecording />
      </section>

      <section className="card settings-card" aria-labelledby="settings-owner">
        <h2 id="settings-owner">What the owner can see</h2>
        <OwnerView />
      </section>

      <AccountSection />

      <AdminLink />

      <AboutSection />
    </section>
  );
}
