// The guide: five short steps, each with a small example and a link to its screen. It is a
// route of its own (/guide), opens by itself once after a first sign-in with no words, and is
// always one click away from Words (when empty) and Settings.

import { useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { getSetting, listWords, setSetting } from '../../data/db';
import { whenIdle } from '../../state/busy';
import { useAppState } from '../../state/AppState';
import { GUIDE_STEPS } from './guideContent';
import './welcome.css';

/** The `settings` key that remembers, on this device, that the guide was shown. */
export const GUIDE_SEEN_KEY = 'guideSeen';

export function GuidePage() {
  // Seeing the guide, by any route, is remembered on this device (the settings table, not the synced rows).
  useEffect(() => {
    void setSetting(GUIDE_SEEN_KEY, true).catch(() => undefined);
  }, []);

  return (
    <section className="guide-page">
      <div className="page-head">
        <h1>Guide</h1>
      </div>
      <p>
        Five short steps. You can open this page again from Settings at any time. For how roots and verbs work, see <Link to="/help">Help</Link>.
      </p>
      <ol className="guide-steps">
        {GUIDE_STEPS.map((step) => (
          <li key={step.id} className="guide-step">
            <div className="card guide-step-card">
              <h2 className="guide-step-title">
                <Icon name={step.icon} size={22} />
                {step.title}
              </h2>
              <p>{step.text}</p>
              {step.example}
              <div className="actions">
                {step.links.map((link, i) => (
                  <Link key={link.to} to={link.to} className={i === 0 ? 'button primary' : 'button'}>
                    {link.label}
                  </Link>
                ))}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * Opens the guide once after a first sign-in on this device, when the active learner has no
 * words and the guide was never seen here. It waits while a screen is busy (a review, an edit).
 * `fresh` is false for a device opened again later, and in the app without accounts.
 */
export function GuideAutoOpen({ fresh }: { fresh: boolean }) {
  const { learner } = useAppState();
  const navigate = useNavigate();
  const learnerId = learner?.id;
  const decided = useRef(false);
  const cancelIdle = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!fresh || learnerId === undefined || decided.current) return undefined;
    let cancelled = false;
    void (async () => {
      const [seen, words] = await Promise.all([getSetting(GUIDE_SEEN_KEY, false), listWords(learnerId)]);
      if (cancelled) return;
      decided.current = true;
      if (seen || words.length > 0) return;
      cancelIdle.current = whenIdle(() => {
        void setSetting(GUIDE_SEEN_KEY, true).then(() => navigate('/guide'));
      });
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [fresh, learnerId, navigate]);

  useEffect(() => () => cancelIdle.current(), []);

  return null;
}
