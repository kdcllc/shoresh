// The learner's word list: what is due, search (niqqud and final letters ignored), the list.

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState } from '../../components/EmptyState';
import { HebrewText } from '../../components/HebrewText';
import { Icon } from '../../components/Icon';
import { countDueReviews, listWords, searchWords } from '../../data/db';
import { formatRoot } from '../../domain/roots';
import type { Word } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import './words.css';

interface Loaded {
  learnerId: string;
  words: Word[];
  total: number;
  due: number;
}

function countLabel(n: number): string {
  return n === 1 ? '1 word' : `${n} words`;
}

function dueLabel(n: number): string {
  return n === 1 ? '1 card due' : `${n} cards due`;
}

/**
 * The search text. It keeps its own state (so the caret never jumps), starts from `?q=`,
 * mirrors each change back to it, and follows `?q=` when it changes for another reason.
 * Values this page wrote itself are remembered, so the late arrival of its own update is
 * not mistaken for an outside change.
 */
function useSearchQuery(): [string, (value: string) => void] {
  const [params, setParams] = useSearchParams();
  const urlQ = params.get('q') ?? '';
  const [query, setQuery] = useState(urlQ);
  const requested = useRef(urlQ);
  const pending = useRef<string[]>([]);
  const seen = useRef(urlQ);

  useEffect(() => {
    if (seen.current === urlQ) return;
    seen.current = urlQ;
    const at = pending.current.indexOf(urlQ);
    if (at !== -1) {
      pending.current = pending.current.slice(at + 1);
      return;
    }
    pending.current = [];
    requested.current = urlQ;
    setQuery(urlQ);
  }, [urlQ]);

  function change(value: string) {
    setQuery(value);
    if (value === requested.current) return;
    requested.current = value;
    pending.current.push(value);
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === '') next.delete('q');
        else next.set('q', value);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  }

  return [query, change];
}

export function WordsPage() {
  const { learner, version } = useAppState();
  const [query, changeQuery] = useSearchQuery();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [shownAgain, setShownAgain] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const learnerId = learner?.id;

  // An installed app often comes back hours later without a reload: count what is due again.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setShownAgain((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  useEffect(() => {
    if (learnerId === undefined) return;
    let cancelled = false;
    void Promise.all([
      searchWords(learnerId, query),
      listWords(learnerId),
      countDueReviews(learnerId, new Date()),
    ]).then(([words, all, due]) => {
      if (!cancelled) setLoaded({ learnerId, words, total: all.length, due });
    });
    return () => {
      cancelled = true;
    };
  }, [learnerId, query, version, shownAgain]);

  const ready = loaded !== null && loaded.learnerId === learnerId;
  const searching = query.trim() !== '';

  function clearSearch() {
    changeQuery('');
    searchRef.current?.focus();
  }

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

      {!ready ? (
        <p role="status">Loading…</p>
      ) : loaded.total === 0 ? (
        <EmptyState
          title="No words yet. Add the words you learned today."
          actions={
            <>
              <Link to="/words/new" className="button primary">
                Add your first word
              </Link>
              <Link to="/words/import" className="button">
                Import a list
              </Link>
              <Link to="/roots" className="button">
                Browse the root list
              </Link>
            </>
          }
        />
      ) : (
        <>
          {loaded.due > 0 ? (
            <div className="due-card">
              <p>
                <strong>{dueLabel(loaded.due)}</strong>
              </p>
              <Link to="/review" className="button primary">
                Start review
              </Link>
            </div>
          ) : (
            <p className="hint">All caught up. Nothing is due right now.</p>
          )}

          <div className="field">
            <label htmlFor="word-search">Search</label>
            <div className="search-box">
              <Icon name="search" size={20} className="search-icon" />
              <input
                id="word-search"
                ref={searchRef}
                type="search"
                aria-label="Search"
                dir="auto"
                value={query}
                onChange={(e: ChangeEvent<HTMLInputElement>) => changeQuery(e.target.value)}
                placeholder="Hebrew or English…"
              />
            </div>
          </div>

          <p className="count" role="status">
            {searching ? `${loaded.words.length} of ${countLabel(loaded.total)}` : countLabel(loaded.total)}
          </p>
          {loaded.words.length === 0 ? (
            <div className="no-match">
              <p className="empty">No words match your search.</p>
              <button type="button" onClick={clearSearch}>
                Clear search
              </button>
            </div>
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
