import React, { Suspense, lazy, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';
import { shouldOpenConsentPage } from './lib/oauthConsentReturn';
import { captureInstallPrompt } from './lib/pwaService';

captureInstallPrompt();

const McpConsentPage = lazy(() =>
  import('./components/McpConsentPage').then((m) => ({ default: m.McpConsentPage }))
);

function getInitialConsentState(): boolean {
  const openConsent = shouldOpenConsentPage(window.location);
  if (!openConsent && window.location.pathname === '/oauth/consent') {
    window.history.replaceState(null, '', '/');
  }
  return openConsent;
}

const Root: React.FC = () => {
  const [showConsent, setShowConsent] = useState<boolean>(getInitialConsentState);

  if (showConsent) {
    return (
      <Suspense fallback={null}>
        <McpConsentPage
          onReturnToApp={() => {
            window.history.replaceState(null, '', '/');
            setShowConsent(false);
          }}
        />
      </Suspense>
    );
  }

  return <App />;
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);
