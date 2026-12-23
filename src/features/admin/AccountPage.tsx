// One account's page: dates and counts, never words or stories. Loaded only from AdminRoute.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { EmptyState } from '../../components/EmptyState';
import { usePageTitle } from '../../components/usePageTitle';
import { adminApi } from '../../data/adminApi';
import type { AdminAccountDetail } from '../../domain/api';
import { errorKind, formatCount, formatDay, formatMoment } from './accounts';
import { AdminError } from './AdminPage';
import type { AdminPageProps } from './AdminRoute';
import { EmailText } from './EmailText';
import './admin.css';

type Load = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; account: AdminAccountDetail };

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="admin-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function AccountView({ id, notFound }: { id: string; notFound: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Each account has its own view (keyed by id), and an answer that arrives after this view is gone is dropped.
  useEffect(() => {
    let current = true;
    adminApi.account(id).then(
      (account) => current && setLoad({ status: 'ready', account }),
      (error: unknown) => current && setLoad({ status: 'error', error }),
    );
    return () => {
      current = false;
    };
  }, [id, attempt]);

  const retry = useCallback(() => {
    // The pressed button goes away: keep keyboard focus on the page, at its heading.
    headingRef.current?.focus();
    setLoad({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  const kind = load.status === 'error' ? errorKind(load.error) : null;
  usePageTitle(kind === 'forbidden' ? 'Page not found' : 'Account');
  if (kind === 'forbidden') return <>{notFound}</>;

  // From the list, Back keeps the list's search, sort and page; opened any other way it goes to the list.
  const fromList = (location.state as { fromAdmin?: unknown } | null)?.fromAdmin === true;
  const back = (
    <Link
      to="/admin"
      className="back-link"
      onClick={(event) => {
        if (!fromList) return;
        event.preventDefault();
        void navigate(-1);
      }}
    >
      Accounts
    </Link>
  );

  let body: ReactNode;
  let heading: ReactNode = 'Account';
  if (load.status === 'loading') {
    body = (
      <p role="status" className="hint">
        Loading account…
      </p>
    );
  } else if (load.status === 'error') {
    body =
      kind === 'not-found' ? (
        <EmptyState title="This account no longer exists." actions={<Link to="/admin">Back to accounts</Link>} />
      ) : (
        <AdminError error={load.error} fallback="The account could not be loaded." onRetry={retry} />
      );
  } else {
    const a = load.account;
    heading = <EmailText email={a.email} />;
    body = (
      <>
        {a.deleting ? (
          <p>
            <span className="badge">Being deleted</span>
          </p>
        ) : null}
        <dl className="card admin-facts">
          <Fact label="Joined">{formatMoment(a.joinedAt, 'date') ?? 'Unknown'}</Fact>
          <Fact label="Last active">{formatDay(a.lastActiveOn) ?? 'Not recorded yet'}</Fact>
          <Fact label="Last change synced">{formatMoment(a.lastChangeAt, 'datetime') ?? 'Nothing synced yet'}</Fact>
          <Fact label="Active sessions">{formatCount(a.sessions)}</Fact>
          <Fact label="Synced items">{formatCount(a.items)}</Fact>
          <Fact label="Learners">{formatCount(a.counts.learners)}</Fact>
          <Fact label="Words">{formatCount(a.counts.words)}</Fact>
          <Fact label="Reviews">{formatCount(a.counts.reviews)}</Fact>
          <Fact label="Stories">{formatCount(a.counts.stories)}</Fact>
        </dl>
        <p className="hint">The admin page does not show words or stories.</p>
        <p className="hint">
          Account id <small translate="no">{a.accountId}</small>
        </p>
      </>
    );
  }

  return (
    <section className="admin-page">
      {back}
      <h1 className="admin-heading" ref={headingRef} tabIndex={-1}>{heading}</h1>
      {body}
    </section>
  );
}

export function AccountPage({ notFound }: AdminPageProps) {
  const { id = '' } = useParams();
  return <AccountView key={id} id={id} notFound={notFound} />;
}
