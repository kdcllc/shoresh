// App header (brand and learner switcher) and the main navigation, which is a bottom bar
// on narrow screens (see styles.css).

import { Link, useLocation } from 'react-router-dom';
import { useAppState } from '../state/AppState';
import { Icon, type IconName } from './Icon';

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  isActive(pathname: string): boolean;
}

const ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Words', icon: 'words', isActive: (p) => p === '/' || p.startsWith('/words') },
  { to: '/review', label: 'Review', icon: 'review', isActive: (p) => p.startsWith('/review') },
  { to: '/roots', label: 'Roots', icon: 'roots', isActive: (p) => p.startsWith('/roots') },
  { to: '/stories', label: 'Stories', icon: 'stories', isActive: (p) => p.startsWith('/stories') },
  { to: '/settings', label: 'Settings', icon: 'settings', isActive: (p) => p.startsWith('/settings') },
];

export function Nav() {
  const { learner, learners, switchLearner } = useAppState();
  const { pathname } = useLocation();

  return (
    <>
      <header className="app-header">
        <Link to="/" className="brand" translate="no">
          Shoresh
        </Link>
        <div className="header-end">
          <div className="learner-switch">
            <span className="learner-pill">
              <Icon name="learner" size={20} />
              <bdi>{learner ? learner.name : '…'}</bdi>
              <Icon name="chevron" size={16} className="learner-chevron" />
              <select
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
            </span>
          </div>
          <Link to="/help" className="help-link" aria-label="Help" aria-current={pathname.startsWith('/help') ? 'page' : undefined}>
            <Icon name="help" size={22} />
          </Link>
        </div>
      </header>
      <nav className="main-nav" aria-label="Main">
        <ul>
          {ITEMS.map((item) => {
            const active = item.isActive(pathname);
            return (
              <li key={item.to}>
                <Link to={item.to} aria-current={active ? 'page' : undefined}>
                  <Icon name={item.icon} size={22} />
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
