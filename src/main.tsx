import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/noto-sans-hebrew/400.css';
import '@fontsource/noto-sans-hebrew/700.css';
import './styles.css';
import { App } from './App';
import { ToastProvider } from './components/Toast';
import { UpdatedNotice } from './features/settings/AboutSection';
import { startAppUpdates } from './state/appUpdate';
import { applyTheme, getThemeChoice } from './state/theme';

applyTheme(getThemeChoice());
startAppUpdates();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <UpdatedNotice />
    </ToastProvider>
    <App />
  </StrictMode>,
);
