import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';
import { captureInstallPrompt } from './lib/pwaService';

captureInstallPrompt();

const McpConsentPage = lazy(() =>
  import('./components/McpConsentPage').then((m) => ({ default: m.McpConsentPage }))
);

const isOAuthConsent = window.location.pathname === '/oauth/consent';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isOAuthConsent ? (
      <Suspense fallback={null}>
        <McpConsentPage />
      </Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>
);
