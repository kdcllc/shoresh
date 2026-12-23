// The two admin routes. This file is in the main bundle; the pages are not: they load from their own
// chunk the first time one of these routes opens. With accounts off the routes show the app's normal
// "Page not found" and the chunk is never fetched.

import { Component, lazy, Suspense, type ReactNode } from 'react';
import { EmptyState } from '../../components/EmptyState';
import { useAccount } from '../../state/AccountState';

const AdminPage = lazy(() => import('./AdminPage').then((m) => ({ default: m.AdminPage })));
const AccountPage = lazy(() => import('./AccountPage').then((m) => ({ default: m.AccountPage })));

/** What the pages in the chunk need from the app: the "Page not found" screen to show instead of themselves. */
export interface AdminPageProps {
  notFound: ReactNode;
}

interface GuardState {
  failed: boolean;
}

/** Catches a chunk that fails to load, so only this screen is replaced and the rest of the app keeps working. */
class ChunkBoundary extends Component<{ title: string; children: ReactNode }, GuardState> {
  override state: GuardState = { failed: false };

  static getDerivedStateFromError(): GuardState {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section>
        <h1>{this.props.title}</h1>
        <EmptyState
          title="This page could not be loaded."
          actions={
            <button type="button" className="button primary" onClick={() => window.location.reload()}>
              Reload
            </button>
          }
        />
      </section>
    );
  }
}

/** Loads a page chunk: a "Loading…" status while it arrives, a message with Reload if it cannot. */
export function ChunkGuard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <ChunkBoundary title={title}>
      <Suspense
        fallback={
          <section>
            <h1>{title}</h1>
            <p role="status" className="hint">
              Loading…
            </p>
          </section>
        }
      >
        {children}
      </Suspense>
    </ChunkBoundary>
  );
}

export function AdminRoute({ page, notFound }: { page: 'accounts' | 'account'; notFound: ReactNode }) {
  const { mode } = useAccount();
  if (mode === 'off') return <>{notFound}</>;
  return page === 'accounts' ? (
    <ChunkGuard title="Admin">
      <AdminPage notFound={notFound} />
    </ChunkGuard>
  ) : (
    <ChunkGuard title="Account">
      <AccountPage notFound={notFound} />
    </ChunkGuard>
  );
}
