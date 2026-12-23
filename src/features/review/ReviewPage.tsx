// Flashcard review of the learner's due words (both directions), graded with SM-2.
// A session is one batch from `dueReviews`; a summary offers the next batch.
// Keyboard: Space shows the answer; 1–4 grade Again / Hard / Good / Easy once it is shown.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { EmptyState } from '../../components/EmptyState';
import { HebrewText } from '../../components/HebrewText';
import { ProgressBar } from '../../components/ProgressBar';
import { useRecount } from '../../components/useRecount';
import { countDueReviews, dueReviews, listWords, saveReview } from '../../data/db';
import { formatRoot } from '../../domain/roots';
import { grade } from '../../domain/srs';
import type { ReviewGrade, ReviewState, Word } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import { setBusy } from '../../state/busy';
import { formatInterval } from './interval';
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

interface Summary {
  /** Cards still due after the batch; null when the count could not be read. */
  remaining: number | null;
}

type Tally = Record<ReviewGrade, number>;
type FocusTarget = 'show' | 'answer' | 'summary';

const EMPTY_TALLY: Tally = { again: 0, hard: 0, good: 0, easy: 0 };

const GRADES: ReadonlyArray<{ grade: ReviewGrade; label: string; key: string }> = [
  { grade: 'again', label: 'Again', key: '1' },
  { grade: 'hard', label: 'Hard', key: '2' },
  { grade: 'good', label: 'Good', key: '3' },
  { grade: 'easy', label: 'Easy', key: '4' },
];

function countLabel(n: number): string {
  return n === 1 ? '1 word' : `${n} words`;
}

function cardsLabel(n: number): string {
  return n === 1 ? '1 card' : `${n} cards`;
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
  const [tally, setTally] = useState<Tally>(EMPTY_TALLY);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const busy = useRef(false);
  // Bumped whenever a fresh session starts, so a save that was running meanwhile is ignored.
  const session = useRef(0);
  const pendingFocus = useRef<FocusTarget | null>(null);
  // Set when a recount replaces what is on screen: if the focused element went away, focus moves here.
  const recoverFocus = useRef<'show' | 'summary' | null>(null);
  const recount = useRecount();
  const locationKey = useLocation().key;
  const seen = useRef({ recount, locationKey });
  const gradesRef = useRef<HTMLDivElement>(null);
  const showRef = useRef<HTMLButtonElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (learnerId === undefined) return;
    let cancelled = false;
    session.current += 1;
    const now = new Date();
    void Promise.all([dueReviews(learnerId, now), listWords(learnerId)]).then(([states, words]) => {
      if (cancelled) return;
      // A count that started while this batch was loading must not replace it.
      session.current += 1;
      const byId = new Map(words.map((w) => [w.id, w]));
      const cards: Card[] = [];
      for (const state of states) {
        const word = byId.get(state.wordId);
        if (word) cards.push({ state, word });
      }
      setLoaded({ learnerId, cards, wordCount: words.length });
      setIndex(0);
      setShowAnswer(false);
      setTally(EMPTY_TALLY);
      setSummary(null);
      setSaveFailed(false);
      if (cards.length === 0) recoverFocus.current = null;
    });
    return () => {
      cancelled = true;
    };
  }, [learnerId, version, round]);

  const ready = loaded !== null && loaded.learnerId === learnerId;
  const cards = ready ? loaded.cards : [];
  const card = cards[index];
  const total = cards.length;

  // A card or the summary is on screen: a sync waits, so it never restarts the session.
  // A layout effect: a review that is left stops being busy before the next screen is laid out.
  const onScreen = ready && (summary !== null || card !== undefined);
  useLayoutEffect(() => {
    if (!onScreen) return undefined;
    setBusy('review', true);
    return () => setBusy('review', false);
  }, [onScreen]);

  // Moves focus once the element it belongs to exists (never on first load).
  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    const el = target === 'show' ? showRef.current : target === 'answer' ? answerRef.current : summaryRef.current;
    if (el) {
      pendingFocus.current = null;
      el.focus();
    }
  });

  // Focus the browser dropped because its element was replaced goes to the new screen's heading or button.
  useLayoutEffect(() => {
    const target = recoverFocus.current;
    if (target === null) return;
    const el = target === 'show' ? showRef.current : summaryRef.current;
    if (!el) return;
    recoverFocus.current = null;
    const active = document.activeElement;
    if (active === null || active === document.body || !document.body.contains(active)) el.focus();
  });

  // The page came back, a minute passed, or Review was pressed again: count what is due now.
  // A session with cards left is never touched, and neither is one whose grade is being saved.
  useEffect(() => {
    if (seen.current.recount === recount && seen.current.locationKey === locationKey) return;
    seen.current = { recount, locationKey };
    if (learnerId === undefined || loaded === null || loaded.learnerId !== learnerId || busy.current) return;
    const inSession = summary === null && index < loaded.cards.length;
    if (inSession) return;
    const started = session.current;
    const shownSummary = summary;
    void countDueReviews(learnerId, new Date()).then(
      (due) => {
        if (session.current !== started || busy.current) return;
        if (shownSummary !== null) {
          if (shownSummary.remaining === due) return;
          recoverFocus.current = 'summary';
          setSummary({ remaining: due });
        } else if (due > 0) {
          recoverFocus.current = 'show';
          setRound((r) => r + 1);
        }
      },
      () => undefined,
    );
  }, [recount, locationKey, learnerId, loaded, summary, index]);

  // After a failed save the message and all four grades must clear the bottom bar.
  useEffect(() => {
    if (saveFailed) gradesRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [saveFailed]);

  const reveal = useCallback(() => {
    pendingFocus.current = 'answer';
    setShowAnswer(true);
  }, []);

  // Each grade's next due time comes from the real scheduler, so the buttons never drift from it.
  const intervals = useMemo(() => {
    if (card === undefined || !showAnswer) return null;
    const now = new Date();
    return GRADES.map((g) => formatInterval(now, grade(card.state, g.grade, now).dueAt));
  }, [card, showAnswer]);

  const onGrade = useCallback(
    async (current: Card, g: ReviewGrade) => {
      if (busy.current || learnerId === undefined) return;
      busy.current = true;
      const started = session.current;
      setSaveFailed(false);
      try {
        try {
          await saveReview(grade(current.state, g, new Date()));
        } catch {
          if (session.current === started) setSaveFailed(true);
          return;
        }
        const last = index + 1 >= total;
        let remaining: number | null = 0;
        if (last) {
          try {
            remaining = await countDueReviews(learnerId, new Date());
          } catch {
            remaining = null;
          }
        }
        // The learner or the data changed while saving: that result belongs to an old session.
        if (session.current !== started) return;
        setTally((t) => ({ ...t, [g]: t[g] + 1 }));
        setShowAnswer(false);
        setIndex(index + 1);
        if (last) {
          pendingFocus.current = 'summary';
          setSummary({ remaining });
        } else {
          pendingFocus.current = 'show';
        }
      } finally {
        busy.current = false;
      }
    },
    [index, total, learnerId],
  );

  const reviewMore = useCallback(() => {
    pendingFocus.current = 'show';
    setLoaded(null);
    setSummary(null);
    setRound((r) => r + 1);
  }, []);

  useEffect(() => {
    if (card === undefined || summary !== null) return;
    const current = card;
    function onKeyDown(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || fromField(e.target)) return;
      // Nothing behind an open dialog or the account panel reacts, wherever the focus is.
      if (document.querySelector('dialog[open], .account-panel') !== null) return;
      if (e.key === ' ' || e.code === 'Space') {
        // A focused button handles Space itself (it clicks); elsewhere Space shows the answer.
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        if (!showAnswer) reveal();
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
  }, [card, summary, showAnswer, onGrade, reveal]);

  const reviewed = tally.again + tally.hard + tally.good + tally.easy;

  let body;
  if (!ready) {
    body = <p role="status">Loading…</p>;
  } else if (summary !== null) {
    body = (
      <section className="review-summary card" aria-labelledby="review-summary-title">
        <h2 id="review-summary-title" ref={summaryRef} tabIndex={-1}>
          Session done
        </h2>
        <p>You reviewed {cardsLabel(reviewed)}.</p>
        <ul className="review-tally">
          {GRADES.filter((g) => tally[g.grade] > 0).map((g) => (
            <li key={g.grade}>
              {g.label}: {tally[g.grade]}
            </li>
          ))}
        </ul>
        {summary.remaining === null || summary.remaining > 0 ? (
          <>
            {summary.remaining !== null && (
              <p>{summary.remaining === 1 ? '1 more card due' : `${summary.remaining} more cards due`}</p>
            )}
            <div className="actions">
              <button type="button" className="button primary" onClick={reviewMore}>
                Review more
              </button>
            </div>
          </>
        ) : (
          <>
            <p>All caught up. Nothing is due right now.</p>
            <p>
              <Link to="/">Back to your words</Link>
            </p>
          </>
        )}
      </section>
    );
  } else if (card === undefined) {
    body = (
      <EmptyState
        title="Nothing to review right now."
        actions={
          <>
            <Link to="/">Back to your words</Link>
            {loaded.wordCount === 0 && <Link to="/words/new">Add word</Link>}
          </>
        }
      >
        <p className="count">You have {countLabel(loaded.wordCount)}.</p>
      </EmptyState>
    );
  } else {
    body = (
      <article className="review-card" aria-label="Flashcard">
        <ProgressBar label="Review progress" value={index} max={total} />
        <p className="review-progress" role="status">
          {index + 1} of {total}
        </p>
        <p className="review-direction">{card.state.direction === 'he-en' ? 'Hebrew → English' : 'English → Hebrew'}</p>

        <div className="review-prompt" data-testid="review-prompt">
          {card.state.direction === 'he-en' ? (
            <HebrewText as="p" text={card.word.hebrew} className="review-hebrew" />
          ) : (
            <p className="review-english">{card.word.english}</p>
          )}
        </div>

        {!showAnswer ? (
          <div className="review-actions">
            <button type="button" ref={showRef} className="button primary" onClick={reveal}>
              Show answer
            </button>
            <p className="review-hint">Press Space to show the answer.</p>
          </div>
        ) : (
          <>
            <div className="review-answer" data-testid="review-answer" ref={answerRef} tabIndex={-1}>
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
            {saveFailed && (
              <p className="error" role="alert">
                Could not save this answer. Try again.
              </p>
            )}
            <div className="review-grades" role="group" aria-label="Grade" ref={gradesRef}>
              {GRADES.map((g, i) => (
                <button
                  key={g.grade}
                  type="button"
                  className={`button ${g.grade === 'good' ? 'primary ' : g.grade === 'again' ? 'danger ' : ''}grade-${g.grade}`}
                  aria-labelledby={`review-grade-${g.grade}-label`}
                  aria-describedby={`review-grade-${g.grade}-when`}
                  onClick={() => void onGrade(card, g.grade)}
                >
                  <span id={`review-grade-${g.grade}-label`} className="review-grade-label">
                    {g.label}
                  </span>
                  <span id={`review-grade-${g.grade}-when`} className="review-grade-when">
                    {intervals?.[i]}
                  </span>
                </button>
              ))}
            </div>
            <p className="review-hint">Keys 1 to 4 grade Again, Hard, Good, Easy.</p>
          </>
        )}
      </article>
    );
  }

  return (
    <section className="review-page">
      <h1>Review</h1>
      {body}
    </section>
  );
}
