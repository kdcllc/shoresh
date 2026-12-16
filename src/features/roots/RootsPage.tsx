// The learner's roots with word counts, a root search box, and the built-in root list.

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { EmptyState } from '../../components/EmptyState';
import { HebrewText } from '../../components/HebrewText';
import { useHebrewKeyboard } from '../../components/useHebrewKeyboard';
import { listRoots } from '../../data/db';
import { formatRoot, parseRoot } from '../../domain/roots';
import { ROOT_FAMILIES } from '../../domain/seed';
import { useAppState } from '../../state/AppState';
import './roots.css';

interface Loaded {
  learnerId: string;
  roots: Array<{ root: string; count: number }>;
}

function countLabel(n: number): string {
  return n === 1 ? '1 word' : `${n} words`;
}

export function RootsPage() {
  const { learner, version } = useAppState();
  const learnerId = learner?.id;
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const keyboard = useHebrewKeyboard({
    fieldRef: inputRef,
    value: query,
    onChange: (value) => {
      setQuery(value);
      setError(false);
    },
    label: 'Find a root',
  });

  useEffect(() => {
    if (learnerId === undefined) return;
    let cancelled = false;
    void listRoots(learnerId).then((roots) => {
      if (!cancelled) setLoaded({ learnerId, roots });
    });
    return () => {
      cancelled = true;
    };
  }, [learnerId, version]);

  function onSearch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const root = parseRoot(query);
    if (root === null) {
      setError(true);
      inputRef.current?.focus();
      return;
    }
    setError(false);
    navigate(`/roots/${root}`);
  }

  const ready = loaded !== null && loaded.learnerId === learnerId;

  return (
    <section className="roots-page">
      <h1>Roots</h1>
      <p className="root-help">
        <Link to="/help#what-is-a-root">How roots work</Link>
      </p>

      <form className="root-search" role="search" onSubmit={onSearch} noValidate>
        <label htmlFor="root-search-input">Find a root</label>
        <div className="inline-form">
          <input
            ref={inputRef}
            inputMode={keyboard.inputMode}
            id="root-search-input"
            type="search"
            lang="he"
            dir="rtl"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setError(false);
            }}
            aria-describedby={error ? 'root-search-help root-search-error' : 'root-search-help'}
            aria-invalid={error}
          />
          {keyboard.toggle}
          <button type="submit" className="button primary">
            Find root
          </button>
        </div>
        {keyboard.panel}
        <p id="root-search-help" className="root-help">
          Type 3 or 4 Hebrew letters, with or without dots, dashes or niqqud.
        </p>
        {error && (
          <p id="root-search-error" className="error" role="alert">
            That is not a Hebrew root
          </p>
        )}
      </form>

      <p>
        <Link to="/build" className="button">
          Build words from a root
        </Link>
      </p>

      <h2>Your roots</h2>
      {!ready ? (
        <p role="status">Loading…</p>
      ) : loaded.roots.length === 0 ? (
        <EmptyState
          title="No roots yet. Give a word a root and it shows here."
          actions={
            <Link to="/words/new" className="button primary">
              Add word
            </Link>
          }
        />
      ) : (
        <ul className="root-grid" aria-label="Your roots">
          {loaded.roots.map(({ root, count }) => (
            <li key={root} className="root-item card">
              <Link to={`/roots/${root}`} className="root-link">
                <HebrewText text={formatRoot(root)} className="root-letters" />
                <span className="root-count">{countLabel(count)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <section className="root-families" aria-labelledby="root-list-heading">
        <h2 id="root-list-heading">Root list</h2>
        <p className="root-help">Built-in root families. Open one to see its words and add them to yours.</p>
        <ul className="root-grid" aria-label="Root list">
          {ROOT_FAMILIES.map((family) => (
            <li key={family.root} className="root-item card">
              <Link to={`/roots/${family.root}`} className="root-link">
                <HebrewText text={formatRoot(family.root)} className="root-letters" />
                <span className="root-meaning">{family.meaning}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}
