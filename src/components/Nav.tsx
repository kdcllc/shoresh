// App header (active learner and learner switcher) and the main navigation, which is a
// bottom bar on narrow screens (see styles.css).

import { Link, useLocation } from 'react-router-dom';
import { useAppState } from '../state/AppState';

interface NavItem {
  to: string;
  label: string;
  isActive(pathname: string): boolean;
}

const ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Words', isActive: (p) => p === '/' || p.startsWith('/words') },
  { to: '/review', label: 'Review', isActive: (p) => p.startsWith('/review') },
  { to: '/roots', label: 'Roots', isActive: (p) => p.startsWith('/roots') },
  { to: '/stories', label: 'Stories', isActive: (p) => p.startsWith('/stories') },
  { to: '/settings', label: 'Settings', isActive: (p) => p.startsWith('/settings') },
];

export function Nav() {
  const { learner, learners, switchLearner } = useAppState();
  const { pathname } = useLocation();

  return (
    <>
      <header className="app-header">
        <Link to="/" className="brand">
          Shoresh
        </Link>
        <div className="learner-switch">
          <span className="learner-name">
            Learner: <bdi>{learner ? learner.name : '…'}</bdi>
          </span>
          <label htmlFor="learner-select" className="visually-hidden">
            Switch learner
          </label>
          <select
            id="learner-select"
            aria-label="Switch learner"
            value={learner?.id ?? ''}
            disabled={learner === null}
            onChange={(e) => void switchLearner(e.target.value)}
          >
            {learner === null && <option value="">Loading…</option>}
            {learners.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </header>
      <nav className="main-nav" aria-label="Main">
        <ul>
          {ITEMS.map((item) => {
            const active = item.isActive(pathname);
            return (
              <li key={item.to}>
                <Link to={item.to} aria-current={active ? 'page' : undefined}>
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
