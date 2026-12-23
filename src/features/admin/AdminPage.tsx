// The accounts page: four totals, search, sort, paging and the list. Read-only. Loaded only from
// AdminRoute, in its own chunk.

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { EmptyState } from '../../components/EmptyState';
import { Icon } from '../../components/Icon';
import { usePageTitle } from '../../components/usePageTitle';
import { adminApi } from '../../data/adminApi';
import type { AdminAccount, AdminAccountList } from '../../domain/api';
import {
  clampPage,
  DEFAULT_SORT,
  errorKind,
  filterAccounts,
  formatCount,
  formatDay,
  formatMoment,
  pageCount,
  pageOf,
  parsePage,
  parseSort,
  resultText,
  SORTS,
  sortAccounts,
  sortColumn,
  totals,
  type SortKey,
} from './accounts';
import type { AdminPageProps } from './AdminRoute';
import { EmailText } from './EmailText';
import './admin.css';

/** The history entry's state key that holds the search text (never the address, which analytics can read). */
const QUERY_KEY = 'adminQuery';

function queryOf(state: unknown): string {
  const value = (state as Record<string, unknown> | null)?.[QUERY_KEY];
  return typeof value === 'string' ? value : '';
}

/** An error with its way out: "Try again", and for an ended sign-in a link that reloads the page. */
export function AdminError({ error, fallback, onRetry }: { error: unknown; fallback: string; onRetry: () => void }) {
  const kind = errorKind(error);
  const text =
    kind === 'offline'
      ? 'You are offline. Connect to the internet, then try again.'
      : kind === 'signed-out'
        ? 'Your sign-in has ended. Sign in again to see this page.'
        : fallback;
  return (
    <div role="alert" className="admin-error">
      <p className="error">{text}</p>
      <div className="actions">
        <button type="button" className="button" onClick={onRetry}>
          Try again
        </button>
        {kind === 'signed-out' ? (
          // A full page load: it shows the sign-in screen, or the notice that the sign-in ended.
          <a className="button primary" href={`${window.location.pathname}${window.location.search}`}>
            Sign in again
          </a>
        ) : null}
      </div>
    </div>
  );
}

type Load = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; data: AdminAccountList };

function Total({ label, value }: { label: string; value: number }) {
  return (
    <div className="card admin-total">
      <dt>{label}</dt>
      <dd>{formatCount(value)}</dd>
    </div>
  );
}

function Cell({ label, number, children }: { label: string; number?: boolean; children: ReactNode }) {
  return (
    <td role="cell" data-label={label} className={number ? 'admin-number' : undefined}>
      {children}
    </td>
  );
}

function Row({ account }: { account: AdminAccount }) {
  return (
    <tr role="row">
      <Cell label="Email">
        <Link to={`/admin/accounts/${encodeURIComponent(account.accountId)}`} state={{ fromAdmin: true }} className="admin-email-link">
          <EmailText email={account.email} />
        </Link>
        {account.deleting ? <span className="badge">Being deleted</span> : null}
      </Cell>
      <Cell label="Joined">
        <span className="admin-date">{formatMoment(account.joinedAt, 'date') ?? 'Unknown'}</span>
      </Cell>
      <Cell label="Last active">
        <span className="admin-date">{formatDay(account.lastActiveOn) ?? 'Not recorded yet'}</span>
      </Cell>
      <Cell label="Synced items" number>
        {formatCount(account.items)}
      </Cell>
      <Cell label="Active sessions" number>
        {formatCount(account.sessions)}
      </Cell>
    </tr>
  );
}

export function AdminPage({ notFound }: AdminPageProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const sort: SortKey = parseSort(params.get('sort'));
  const pageParam = parsePage(params.get('page'));

  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<{ error: unknown } | null>(null);
  const [query, setQuery] = useState(() => queryOf(location.state));
  const latest = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const fetchList = useCallback((first: boolean) => {
    const mine = ++latest.current;
    adminApi.accounts().then(
      (data) => {
        if (mine !== latest.current) return;
        setLoad({ status: 'ready', data });
        setRefreshing(false);
      },
      (error: unknown) => {
        if (mine !== latest.current) return;
        if (first) setLoad({ status: 'error', error });
        else setRefreshError({ error });
        setRefreshing(false);
      },
    );
  }, []);

  useEffect(() => {
    fetchList(true);
    return () => {
      latest.current += 1;
    };
  }, [fetchList]);

  const failure = load.status === 'error' ? load.error : refreshError?.error;
  const forbidden = failure !== undefined && errorKind(failure) === 'forbidden';
  usePageTitle(forbidden ? 'Page not found' : 'Admin');
  if (forbidden) return <>{notFound}</>;

  /** Replaces the history entry: the address and state change, the scroll position and the back button do not. */
  function update(next: { sort?: SortKey; page?: number; query?: string }) {
    const search = new URLSearchParams(location.search);
    const nextSort = next.sort ?? sort;
    if (nextSort === DEFAULT_SORT) search.delete('sort');
    else search.set('sort', nextSort);
    if (next.page === undefined || next.page <= 1) search.delete('page');
    else search.set('page', String(next.page));
    const text = search.toString();
    const state = { ...(location.state as Record<string, unknown> | null), [QUERY_KEY]: next.query ?? query };
    navigate({ pathname: location.pathname, search: text === '' ? '' : `?${text}` }, { replace: true, preventScrollReset: true, state });
  }

  function onSearch(value: string) {
    setQuery(value);
    update({ query: value });
  }

  function clearSearch() {
    setQuery('');
    update({ query: '' });
    searchRef.current?.focus();
  }

  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshError(null);
    fetchList(false);
  };

  const tryAgain = () => {
    // The pressed button goes away: keep keyboard focus on the page, at its heading.
    headingRef.current?.focus();
    if (load.status === 'error') {
      setLoad({ status: 'loading' });
      fetchList(true);
    } else refresh();
  };

  let body: ReactNode;
  if (load.status === 'loading') {
    body = (
      <p role="status" className="hint">
        Loading accounts…
      </p>
    );
  } else if (load.status === 'error') {
    body = <AdminError error={load.error} fallback="The accounts could not be loaded." onRetry={tryAgain} />;
  } else {
    const { data } = load;
    const sum = totals(data.accounts, data.generatedAt);
    const searching = query.trim() !== '';
    const matches = sortAccounts(filterAccounts(data.accounts, query), sort);
    const pages = pageCount(matches.length);
    const page = clampPage(pageParam, matches.length);
    const rows = pageOf(matches, page);
    const sorted = sortColumn(sort);
    const ariaSort = (column: 'joined' | 'active' | 'items') => (sorted.column === column ? sorted.order : undefined);

    body = (
      <>
        {refreshError !== null ? <AdminError error={refreshError.error} fallback="The accounts could not be loaded." onRetry={tryAgain} /> : null}
        <dl className="admin-totals">
          <Total label="Accounts" value={sum.accounts} />
          <Total label="New, last 7 days" value={sum.new7} />
          <Total label="New, last 30 days" value={sum.new30} />
          <Total label="Active, last 7 days" value={sum.active7} />
        </dl>
        {data.truncated ? <p className="notice">Not every account is counted or listed here.</p> : null}
        {data.accounts.length === 0 ? (
          <>
            <p role="status" className="count">
              {resultText(0, 0, false)}
            </p>
            <EmptyState title="No accounts yet.">Accounts show here after someone signs up.</EmptyState>
          </>
        ) : (
          <>
            <div className="admin-controls">
              <div className="field">
                <label htmlFor="admin-search">Search by email</label>
                <div className="search-box">
                  <Icon name="search" size={20} className="search-icon" />
                  <input
                    id="admin-search"
                    name="search"
                    ref={searchRef}
                    type="search"
                    autoComplete="off"
                    spellCheck={false}
                    value={query}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => onSearch(e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="admin-sort">Sort by</label>
                <select id="admin-sort" name="sort" value={sort} onChange={(e) => update({ sort: parseSort(e.target.value), query })}>
                  {SORTS.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p role="status" className="count">
              {resultText(matches.length, data.accounts.length, searching, data.accounts.filter((a) => a.deleting).length)}
            </p>
            {matches.length === 0 ? (
              <EmptyState
                title={`No account matches “${query.trim()}”.`}
                actions={
                  <button type="button" className="button" onClick={clearSearch}>
                    Clear search
                  </button>
                }
              />
            ) : (
              <table role="table" className="admin-table">
                <caption className="visually-hidden">Accounts</caption>
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col">
                      Email
                    </th>
                    <th role="columnheader" scope="col" aria-sort={ariaSort('joined')}>
                      Joined
                    </th>
                    <th role="columnheader" scope="col" aria-sort={ariaSort('active')}>
                      Last active
                    </th>
                    <th role="columnheader" scope="col" aria-sort={ariaSort('items')} className="admin-number">
                      Synced items
                    </th>
                    <th role="columnheader" scope="col" className="admin-number">
                      Active sessions
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {rows.map((account) => (
                    <Row key={account.accountId} account={account} />
                  ))}
                </tbody>
              </table>
            )}
            {pages > 1 ? (
              <nav className="admin-pager" aria-label="Pages">
                {/* aria-disabled, not disabled: a button that stops working keeps keyboard focus. */}
                <button type="button" className="button" aria-disabled={page <= 1} onClick={() => page > 1 && update({ page: page - 1 })}>
                  Previous
                </button>
                <span className="count">{`Page ${formatCount(page)} of ${formatCount(pages)}`}</span>
                <button type="button" className="button" aria-disabled={page >= pages} onClick={() => page < pages && update({ page: page + 1 })}>
                  Next
                </button>
              </nav>
            ) : null}
          </>
        )}
      </>
    );
  }

  return (
    <section className="admin-page">
      <div className="page-head">
        <h1 ref={headingRef} tabIndex={-1}>
          Accounts
        </h1>
        {load.status === 'ready' ? (
          <div className="page-head-actions">
            <button type="button" className="button" aria-disabled={refreshing} onClick={refresh}>
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        ) : null}
      </div>
      {load.status === 'ready' ? (
        <p className="hint">
          Updated <time dateTime={load.data.generatedAt}>{formatMoment(load.data.generatedAt, 'datetime')}</time>
        </p>
      ) : null}
      {body}
    </section>
  );
}
