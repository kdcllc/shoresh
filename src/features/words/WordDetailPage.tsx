// One word: its details, root link, Pealim lookup, edit (reuses WordForm) and delete.

import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { deleteWord, getWord } from '../../data/db';
import { BINYANIM, formatRoot, pealimSearchUrl } from '../../domain/roots';
import type { Word } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import { WordForm } from './WordForm';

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

const FORM_LABELS: ReadonlyArray<{ key: keyof NonNullable<Word['forms']>; label: string }> = [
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
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getWord(id).then((word) => {
      if (!cancelled) setLoaded({ id, word: word ?? null });
    });
    return () => {
      cancelled = true;
    };
  }, [id, version]);

  if (loaded === null || loaded.id !== id) return <p role="status">Loading…</p>;

  const { word } = loaded;
  if (word === null) {
    return (
      <section>
        <h1>Word not found</h1>
        <p>
          <Link to="/">Back to your words</Link>
        </p>
      </section>
    );
  }

  if (editing) return <WordForm key={word.id} word={word} onCancel={() => setEditing(false)} />;

  async function onDelete(target: Word) {
    if (!window.confirm(`Delete "${target.english}" from your words?`)) return;
    await deleteWord(target.id);
    refresh();
    navigate('/');
  }

  const binyan = word.binyan ? BINYANIM.find((b) => b.id === word.binyan) : undefined;
  const forms = FORM_LABELS.filter(({ key }) => word.forms?.[key]);

  return (
    <section className="word-detail">
      <p>
        <Link to="/">Back to words</Link>
      </p>
      <HebrewText as="h1" text={word.hebrew} className="word-title" />
      {word.transliteration && <p className="word-translit">{word.transliteration}</p>}
      <p className="word-english">{word.english}</p>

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

      {word.notes && (
        <p className="notes" dir="auto">
          {word.notes}
        </p>
      )}

      {word.root && (
        <p>
          <a href={pealimSearchUrl(word.root)} target="_blank" rel="noopener noreferrer">
            Look up on Pealim
          </a>
        </p>
      )}

      <div className="actions">
        <button type="button" onClick={() => setEditing(true)}>
          Edit
        </button>
        <button type="button" className="danger" onClick={() => void onDelete(word)}>
          Delete
        </button>
      </div>
    </section>
  );
}
