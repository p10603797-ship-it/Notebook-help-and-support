import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/tokens.css';
import '../styles/components.css';
import '../styles/app.css';
import './hosted.css';
import { HostedApp } from './App';
import { applyTheme, appliedTheme, getThemePref, setHostTheme } from '../lib/prefs';

// Claude tells the page which theme the viewer uses (data-theme on <html>); "Auto" follows it,
// including when it changes while Parley is open.
const root = document.documentElement;
const readHost = () => {
  const t = root.dataset.theme;
  return t === 'dark' || t === 'light' ? t : null;
};
setHostTheme(readHost());
applyTheme();
new MutationObserver(() => {
  const t = readHost();
  if (t && t !== appliedTheme()) {
    setHostTheme(t);
    applyTheme();
  }
}).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (getThemePref() === 'system') applyTheme('system');
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HostedApp />
  </StrictMode>,
);
