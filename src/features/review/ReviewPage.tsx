// Flashcard review of the learner's due words (both directions), graded with SM-2.
// Keyboard: Space shows the answer; 1–4 grade Again / Hard / Good / Easy once it is shown.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { dueReviews, listWords, saveReview } from '../../data/db';
import { formatRoot } from '../../domain/roots';
import { grade } from '../../domain/srs';
import type { ReviewGrade, ReviewState, Word } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import './review.css';

interface Card {
  state: ReviewState;
  word: Word;
}

interface Loaded {
  learnerId: string;
  cards: Card[];
  wordCount: number;
}

const GRADES: ReadonlyArray<{ grade: ReviewGrade; label: string; key: string }> = [
  { grade: 'again', label: 'Again', key: '1' },
  { grade: 'hard', label: 'Hard', key: '2' },
  { grade: 'good', label: 'Good', key: '3' },
  { grade: 'easy', label: 'Easy', key: '4' },
];

function countLabel(n: number): string {
  return n === 1 ? '1 word' : `${n} words`;
}

/** True when the key press comes from a form field, which handles its own typing. */
function fromField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

export function ReviewPage() {
  const { learner, version } = useAppState();
  const learnerId = learner?.id;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [index, setIndex] = useState(0);
  const [showAnswer, setShowAnswer] = useState(false);
  const [round, setRound] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (learnerId === undefined) return;
    let cancelled = false;
    const now = new Date();
    void Promise.all([dueReviews(learnerId, now), listWords(learnerId)]).then(([states, words]) => {
      if (cancelled) return;
      const byId = new Map(words.map((w) => [w.id, w]));
      const cards: Card[] = [];
      for (const state of states) {
        const word = byId.get(state.wordId);
        if (word) cards.push({ state, word });
      }
      setLoaded({ learnerId, cards, wordCount: words.length });
      setIndex(0);
      setShowAnswer(false);
    });
    return () => {
      cancelled = true;
    };
  }, [learnerId, version, round]);

  const ready = loaded !== null && loaded.learnerId === learnerId;
  const cards = ready ? loaded.cards : [];
  const card = cards[index];
  const total = cards.length;

  const onGrade = useCallback(
    async (current: Card, g: ReviewGrade) => {
      if (busy.current) return;
      busy.current = true;
      try {
        await saveReview(grade(current.state, g, new Date()));
        setShowAnswer(false);
        setIndex(index + 1);
        // After the last card, look again: more may be due than one batch held.
        if (index + 1 >= total) setRound((r) => r + 1);
      } finally {
        busy.current = false;
      }
    },
    [index, total],
  );

  useEffect(() => {
    if (card === undefined) return;
    const current = card;
    function onKeyDown(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || fromField(e.target)) return;
      if (e.key === ' ' || e.code === 'Space') {
        // A focused button handles Space itself (it clicks); elsewhere Space shows the answer.
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        setShowAnswer(true);
        return;
      }
      const choice = GRADES.find((g) => g.key === e.key);
      if (choice && showAnswer) {
        e.preventDefault();
        void onGrade(current, choice.grade);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [card, showAnswer, onGrade]);

  return (
    <section className="review-page">
      <h1>Review</h1>
      {!ready ? (
        <p role="status">Loading…</p>
      ) : card === undefined ? (
        <div className="review-empty">
          <p className="empty">Nothing to review right now.</p>
          <p className="count">You have {countLabel(loaded.wordCount)}.</p>
          <p>
            <Link to="/">Back to your words</Link>
          </p>
        </div>
      ) : (
        <article className="review-card" aria-label="Flashcard">
          <p className="review-progress" role="status">
            {index + 1} of {total}
          </p>
          <p className="review-direction">
            {card.state.direction === 'he-en' ? 'Hebrew → English' : 'English → Hebrew'}
          </p>

          <div className="review-prompt" data-testid="review-prompt">
            {card.state.direction === 'he-en' ? (
              <HebrewText as="p" text={card.word.hebrew} className="review-hebrew" />
            ) : (
              <p className="review-english">{card.word.english}</p>
            )}
          </div>

          {!showAnswer ? (
            <div className="review-actions">
              <button type="button" className="button primary" onClick={() => setShowAnswer(true)}>
                Show answer
              </button>
              <p className="review-hint">Press Space to show the answer.</p>
            </div>
          ) : (
            <>
              <div className="review-answer" data-testid="review-answer">
                <HebrewText as="p" text={card.word.hebrew} className="review-hebrew" />
                {card.word.transliteration && <p className="review-translit">{card.word.transliteration}</p>}
                <p className="review-english">{card.word.english}</p>
                {card.word.root && (
                  <p className="review-root">
                    Root{' '}
                    <Link to={`/roots/${card.word.root}`} className="root-chip">
                      <HebrewText text={formatRoot(card.word.root)} />
                    </Link>
                  </p>
                )}
              </div>
              <div className="review-grades" role="group" aria-label="Grade">
                {GRADES.map((g) => (
                  <button
                    key={g.grade}
                    type="button"
                    className={`button grade-${g.grade}`}
                    onClick={() => void onGrade(card, g.grade)}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
              <p className="review-hint">Keys 1 to 4 grade Again, Hard, Good, Easy.</p>
            </>
          )}
        </article>
      )}
    </section>
  );
}
