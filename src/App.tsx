import type { ReactNode } from 'react';
import { BrowserRouter, Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { Nav } from './components/Nav';
import { ReviewPage } from './features/review/ReviewPage';
import { RootPage } from './features/roots/RootPage';
import { RootsPage } from './features/roots/RootsPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { StoriesPage } from './features/stories/StoriesPage';
import { WordDetailPage } from './features/words/WordDetailPage';
import { ImportPage } from './features/words/ImportPage';
import { WordForm } from './features/words/WordForm';
import { WordsPage } from './features/words/WordsPage';
import { AppStateProvider } from './state/AppState';

export interface AppProps {
  /** `'memory'` uses a MemoryRouter (tests); default `'browser'`. */
  router?: 'browser' | 'memory';
  /** First path for the MemoryRouter; default `/`. */
  initialPath?: string;
}

function NotFound() {
  return (
    <section>
      <h1>Page not found</h1>
      <p>
        <Link to="/">Back to your words</Link>
      </p>
    </section>
  );
}

function Router({ router, initialPath, children }: Required<AppProps> & { children: ReactNode }) {
  return router === 'memory' ? (
    <MemoryRouter initialEntries={[initialPath]}>{children}</MemoryRouter>
  ) : (
    <BrowserRouter>{children}</BrowserRouter>
  );
}

export function App({ router = 'browser', initialPath = '/' }: AppProps = {}) {
  return (
    <AppStateProvider>
      <Router router={router} initialPath={initialPath}>
        <div className="app">
          <Nav />
          <main className="app-main">
            <Routes>
              <Route path="/" element={<WordsPage />} />
              <Route path="/words/new" element={<WordForm />} />
              <Route path="/words/import" element={<ImportPage />} />
              <Route path="/words/:id" element={<WordDetailPage />} />
              <Route path="/review" element={<ReviewPage />} />
              <Route path="/roots" element={<RootsPage />} />
              <Route path="/roots/:root" element={<RootPage />} />
              <Route path="/stories" element={<StoriesPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </main>
        </div>
      </Router>
    </AppStateProvider>
  );
}
