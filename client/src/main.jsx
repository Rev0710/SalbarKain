import './utils/legacyBrowsers.js';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './utils/installPrompt.js';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import './index.css';
createRoot(document.getElementById('root')).render(<React.StrictMode><ErrorBoundary><App/></ErrorBoundary></React.StrictMode>);

// Opening splash (in index.html): let its logo animation finish, then fade it out.
const splash = document.getElementById('app-splash');
if (splash) {
  const shown = Date.now() - (window.__splashStart || Date.now());
  window.setTimeout(() => {
    splash.classList.add('is-done');
    window.setTimeout(() => splash.remove(), 340);
  }, Math.max(0, 1650 - shown));
}
