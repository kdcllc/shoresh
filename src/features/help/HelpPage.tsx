// The Help page: short lessons about roots, binyanim, tenses, weak roots, noun patterns and labels,
// then a lesson on typing Hebrew and the full lists of noun patterns and rule notes. Works offline
// (nothing is fetched). A lesson address (/help#weak-roots) scrolls to its heading and focuses it.

import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { NOUN_PATTERNS } from '../../domain/morphology/nouns';
import { RULE_NOTES } from '../../domain/morphology/ruleNotes';
import { MixedText } from '../build/MixedText';
import { HELP_LESSONS, HELP_REFERENCE, RELIABILITY_TEXT } from './helpContent';
import './help.css';

const SECTION_IDS: readonly string[] = [
  ...HELP_LESSONS.map((l) => l.id),
  ...HELP_LESSONS.filter((l) => l.partAddresses).flatMap((l) => l.parts.map((p) => p.id)),
  ...HELP_REFERENCE.map((r) => r.id),
];
const SCROLL_TRIES = 20;

/** Moves to the heading of a section and focuses it; a scroll that jsdom cannot do is skipped. */
function reveal(id: string, focus: boolean): boolean {
  const heading = document.getElementById(id);
  if (!heading) return false;
  if (typeof heading.scrollIntoView === 'function') {
    heading.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'start' });
  }
  if (focus) heading.focus({ preventScroll: true });
  return true;
}

export function HelpPage() {
  const { hash, key } = useLocation();

  // `key` changes on every visit to an address, so a second tap on the same link works again.
  useEffect(() => {
    const id = hash.slice(1);
    if (!SECTION_IDS.includes(id)) return undefined;
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      if (reveal(id, true)) {
        // Scroll once more after the layout settles; the first scroll may have come before the fonts.
        frame = requestAnimationFrame(() => reveal(id, false));
        return;
      }
      tries += 1;
      if (tries < SCROLL_TRIES) frame = requestAnimationFrame(attempt);
    };
    attempt();
    return () => cancelAnimationFrame(frame);
  }, [hash, key]);

  return (
    <section className="help-page">
      <div className="page-head">
        <h1>Help</h1>
      </div>
      <p>Short lessons on how Shoresh builds Hebrew verbs and nouns from a root, and on typing Hebrew. The examples are built by the same rules the Build words screen uses.</p>

      <nav aria-label="Contents" className="help-contents">
        <ol>
          {[...HELP_LESSONS, ...HELP_REFERENCE].map((s) => (
            <li key={s.id}>
              <Link to={`/help#${s.id}`}>{s.title}</Link>
            </li>
          ))}
        </ol>
      </nav>

      {HELP_LESSONS.map((lesson) => (
        <section key={lesson.id} className="help-lesson" aria-labelledby={lesson.id}>
          <h2 id={lesson.id} tabIndex={-1}>
            {lesson.title}
          </h2>
          {lesson.parts.map((part) => (
            <div key={part.id} className="card help-part">
              {part.title && (
                <h3 id={lesson.partAddresses ? part.id : undefined} tabIndex={lesson.partAddresses ? -1 : undefined}>
                  {part.title}
                </h3>
              )}
              {part.body}
            </div>
          ))}
          {lesson.id === 'build-a-word' && (
            <p>
              <Link to={`/build?root=${encodeURIComponent('כתב')}&binyan=paal`} className="button">
                Try it on Build words
              </Link>
            </p>
          )}
          {lesson.id === 'weak-roots' && (
            <p>
              <Link to={`/build?root=${encodeURIComponent('ישב')}`} className="button">
                Try a root on Build words
              </Link>
            </p>
          )}
        </section>
      ))}

      <section className="help-lesson" aria-labelledby="all-patterns">
        <h2 id="all-patterns" tabIndex={-1}>
          All noun patterns
        </h2>
        <p>
          In each name, C stands for a root letter and 22 for a doubled middle letter. The Hebrew name shows the same shape on a sample root. Tsere is the vowel sign of two dots side by side, said "e".
        </p>
        <ul className="help-list" aria-label="Noun patterns">
          {NOUN_PATTERNS.map((p) => (
            <li key={p.id} className="card help-item">
              <p className="help-item-head">
                <strong>{p.notation}</strong> <HebrewText text={p.hebrewName} />
              </p>
              <p><MixedText text={p.meaning} /></p>
              <p className="root-help">{RELIABILITY_TEXT[p.reliability]}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="help-lesson" aria-labelledby="all-notes">
        <h2 id="all-notes" tabIndex={-1}>
          All "why this form?" notes
        </h2>
        <ul className="help-list" aria-label="Rule notes">
          {Object.entries(RULE_NOTES).map(([id, note]) => (
            <li key={id} className="card help-item">
              <p className="help-item-head">
                <strong><MixedText text={note.title} /></strong> <HebrewText text={note.example} />
              </p>
              <p><MixedText text={note.text} /></p>
            </li>
          ))}
        </ul>
      </section>

      <p>
        <Link to={`/build?root=${encodeURIComponent('כתב')}`} className="button primary">
          Build words from a root
        </Link>
      </p>
    </section>
  );
}
