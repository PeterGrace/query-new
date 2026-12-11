import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './qn/theme.css';
import './index.css';
import { QnProvider, ErrorBoundary } from './qn';
import { SnapshotView, setRenderError } from './qn/health';

const root = ReactDOM.createRoot(document.getElementById('root')!);

// App is imported dynamically so a compile error in it (mid-build) doesn't
// blank the page: we show the last good render until it loads.
function load() {
  import('./App')
    .then(({ default: App }) => {
      setRenderError(null);
      root.render(
        <React.StrictMode>
          <QnProvider>
            <ErrorBoundary>
              <App />
            </ErrorBoundary>
          </QnProvider>
        </React.StrictMode>,
      );
    })
    .catch((err: Error) => {
      setRenderError(err);
      root.render(
        <QnProvider>
          <SnapshotView />
        </QnProvider>,
      );
      // Vite reloads the page when the broken module changes; poll as a backstop.
      setTimeout(load, 3000);
    });
}
load();
