import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary';
import {EntitlementProvider} from './contexts/EntitlementContext';
import {FirebaseProvider} from './contexts/FirebaseContext';
import {ThemeProvider} from './contexts/ThemeContext';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <ThemeProvider>
      <FirebaseProvider>
        <EntitlementProvider>
          <App />
        </EntitlementProvider>
      </FirebaseProvider>
    </ThemeProvider>
  </ErrorBoundary>
);
