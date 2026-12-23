import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/noto-sans-hebrew/400.css';
import '@fontsource/noto-sans-hebrew/700.css';
import './styles.css';
import { App } from './App';
import { startKeepStorage } from './data/keepStorage';
import { startAppUpdates } from './state/appUpdate';
import { startClarity } from './state/clarity';
import { applyTheme, getThemeChoice } from './state/theme';

applyTheme(getThemeChoice());
startAppUpdates();
startClarity();
startKeepStorage();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
