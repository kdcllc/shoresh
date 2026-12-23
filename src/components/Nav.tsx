// App header (brand and account menu) and the main navigation, which is a bottom bar
// on narrow screens (see styles.css).

import { Link, useLocation } from 'react-router-dom';
import { AccountMenu } from './AccountMenu';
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
  const { pathname } = useLocation();

  return (
    <>
      <header className="app-header">
        <Link to="/" className="brand" translate="no">
          Shoresh
        </Link>
        <div className="header-end">
          <AccountMenu />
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
