// One word: its details, root link, Pealim lookup, edit (reuses WordForm) and delete.

import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { HebrewText } from '../../components/HebrewText';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { deleteWord, getWord } from '../../data/db';
import { BINYANIM, formatRoot, pealimSearchUrl } from '../../domain/roots';
import type { Word } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import { WordForm } from './WordForm';
import './words.css';

const POS_LABEL: Readonly<Record<Word['partOfSpeech'], string>> = {
  noun: 'Noun',
  verb: 'Verb',
  adjective: 'Adjective',
  adverb: 'Adverb',
  preposition: 'Preposition',
  pronoun: 'Pronoun',
  phrase: 'Phrase',
  other: 'Other',
};

const FORM_LABELS: ReadonlyArray<{
  key: keyof NonNullable<Word['forms']>;
  label: string;
}> = [
  { key: 'infinitive', label: 'Infinitive' },
  { key: 'presentMs', label: 'Present, masculine singular' },
  { key: 'presentFs', label: 'Present, feminine singular' },
  { key: 'presentMp', label: 'Present, masculine plural' },
  { key: 'presentFp', label: 'Present, feminine plural' },
  { key: 'past3ms', label: 'Past, he' },
];

interface Loaded {
  id: string;
  word: Word | null;
}

export function WordDetailPage() {
  const { id = '' } = useParams();
  const { version, refresh } = useAppState();
  const navigate = useNavigate();
  const toast = useToast();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const deleting = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void getWord(id).then((word) => {
      if (!cancelled) setLoaded({ id, word: word ?? null });
    });
    return () => {
      cancelled = true;
    };
  }, [id, version]);

  // After Cancel or Save, focus goes back to the button that opened the form.
  useEffect(() => {
    if (wasEditing.current && !editing) editButtonRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (loaded === null || loaded.id !== id) return <p role="status">Loading…</p>;

  const { word } = loaded;
  if (word === null) {
    return (
      <section>
        <Link to="/" className="back-link">
          <Icon name="back" size={18} />
          Back to words
        </Link>
        <h1>Word not found</h1>
        <p className="empty">There is no word at this address. It may have been deleted.</p>
      </section>
    );
  }

  if (editing) {
    return <WordForm key={word.id} word={word} onCancel={() => setEditing(false)} onSaved={() => setEditing(false)} />;
  }

  async function onDelete(target: Word) {
    if (deleting.current) return;
    deleting.current = true;
    setConfirming(false);
    try {
      await deleteWord(target.id);
    } catch (err) {
      deleting.current = false;
      setDeleteError(err instanceof Error ? err.message : 'Could not delete the word.');
      return;
    }
    refresh();
    toast.show(
      <>
        Deleted <HebrewText text={target.hebrew} />
      </>,
    );
    navigate('/');
  }

  const binyan = word.binyan ? BINYANIM.find((b) => b.id === word.binyan) : undefined;
  const forms = FORM_LABELS.filter(({ key }) => word.forms?.[key]);

  return (
    <section className="word-detail">
      <Link to="/" className="back-link">
        <Icon name="back" size={18} />
        Back to words
      </Link>
      <HebrewText as="h1" text={word.hebrew} className="word-title" />
      <div className="word-lead">
        {word.transliteration && <p className="word-translit">{word.transliteration}</p>}
        <p className="word-english">{word.english}</p>
      </div>

      <div className="actions">
        <button type="button" ref={editButtonRef} onClick={() => setEditing(true)}>
          <Icon name="edit" size={18} />
          Edit
        </button>
        <button type="button" className="danger" onClick={() => setConfirming(true)}>
          <Icon name="trash" size={18} />
          Delete
        </button>
      </div>
      {deleteError && (
        <p className="error" role="alert">
          {deleteError}
        </p>
      )}

      <div className="card">
        <dl className="details">
          <dt>Part of speech</dt>
          <dd>{POS_LABEL[word.partOfSpeech]}</dd>
          {word.gender && (
            <>
              <dt>Gender</dt>
              <dd>{word.gender === 'masculine' ? 'Masculine' : 'Feminine'}</dd>
            </>
          )}
          {word.root && (
            <>
              <dt>Root</dt>
              <dd>
                <Link to={`/roots/${word.root}`} className="root-chip">
                  <HebrewText text={formatRoot(word.root)} />
                </Link>
              </dd>
            </>
          )}
          {binyan && (
            <>
              <dt>Binyan</dt>
              <dd>
                {binyan.name} (<HebrewText text={binyan.hebrew} />)
              </dd>
            </>
          )}
          {word.pattern && (
            <>
              <dt>Pattern</dt>
              <dd>{word.pattern}</dd>
            </>
          )}
          {forms.map(({ key, label }) => (
            <div key={key} className="details-row">
              <dt>{label}</dt>
              <dd>
                <HebrewText text={word.forms?.[key] ?? ''} />
              </dd>
            </div>
          ))}
          {word.source && (
            <>
              <dt>Source</dt>
              <dd>
                <bdi>{word.source}</bdi>
              </dd>
            </>
          )}
          {word.tags.length > 0 && (
            <>
              <dt>Tags</dt>
              <dd>
                <bdi>{word.tags.join(', ')}</bdi>
              </dd>
            </>
          )}
        </dl>
      </div>

      {word.notes && (
        <p className="notes" dir="auto">
          {word.notes}
        </p>
      )}

      {word.root && (
        <p>
          <a href={pealimSearchUrl(word.root)} target="_blank" rel="noopener noreferrer" className="pealim-link">
            Look up on Pealim
            <Icon name="external" size={16} />
          </a>
        </p>
      )}

      <ConfirmDialog
        open={confirming}
        title="Delete this word?"
        confirmLabel="Delete word"
        cancelLabel="Keep word"
        onConfirm={() => void onDelete(word)}
        onCancel={() => setConfirming(false)}
      >
        <p>
          <HebrewText text={word.hebrew} /> ({word.english}) will be deleted, and its review history goes with it.
        </p>
      </ConfirmDialog>
    </section>
  );
}
