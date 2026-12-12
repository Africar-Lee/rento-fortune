import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

declare global {
  interface Window {
    __rentoBooted?: boolean;
  }
}

// The page's loader (scripts/asset-loader.js) may start a second copy of the app from the other
// source when the first is slow; only the first copy to get here mounts.
if (!window.__rentoBooted) {
  window.__rentoBooted = true;
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
