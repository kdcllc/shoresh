// The learner's word list with search (niqqud and final letters ignored).

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { listWords, searchWords } from '../../data/db';
import { formatRoot } from '../../domain/roots';
import type { Word } from '../../domain/types';
import { useAppState } from '../../state/AppState';

interface Loaded {
  learnerId: string;
  words: Word[];
  total: number;
}

function countLabel(n: number): string {
  return n === 1 ? '1 word' : `${n} words`;
}

export function WordsPage() {
  const { learner, version } = useAppState();
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const learnerId = learner?.id;

  useEffect(() => {
    if (learnerId === undefined) return;
    let cancelled = false;
    void Promise.all([searchWords(learnerId, query), listWords(learnerId)]).then(([words, all]) => {
      if (!cancelled) setLoaded({ learnerId, words, total: all.length });
    });
    return () => {
      cancelled = true;
    };
  }, [learnerId, query, version]);

  const ready = loaded !== null && loaded.learnerId === learnerId;
  const searching = query.trim() !== '';

  return (
    <section className="words-page">
      <div className="page-head">
        <h1>Words</h1>
        <div className="page-head-actions">
          <Link to="/words/import" className="button">
            Import words
          </Link>
          <Link to="/words/new" className="button primary">
            Add word
          </Link>
        </div>
      </div>

      <div className="field">
        <label htmlFor="word-search">Search</label>
        <input
          id="word-search"
          type="search"
          aria-label="Search"
          dir="auto"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Hebrew, English or transliteration"
        />
      </div>

      {!ready ? (
        <p role="status">Loading…</p>
      ) : loaded.total === 0 ? (
        <p className="empty">No words yet. Add the words you learned today.</p>
      ) : (
        <>
          <p className="count" role="status">
            {searching ? `${loaded.words.length} of ${countLabel(loaded.total)}` : countLabel(loaded.total)}
          </p>
          {loaded.words.length === 0 ? (
            <p className="empty">No words match your search.</p>
          ) : (
            <ul className="word-list">
              {loaded.words.map((word) => (
                <li key={word.id} className="word-item">
                  <Link to={`/words/${word.id}`} className="word-link">
                    <HebrewText text={word.hebrew} className="word-hebrew" />
                    {word.transliteration && <span className="word-translit">{word.transliteration}</span>}
                    <span className="word-english">{word.english}</span>
                  </Link>
                  {word.root && (
                    <Link to={`/roots/${word.root}`} className="root-chip">
                      <span className="visually-hidden">Root </span>
                      <HebrewText text={formatRoot(word.root)} />
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
