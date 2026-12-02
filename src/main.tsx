import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// StrictMode is intentionally not used: it double-invokes effects in development,
// which would spawn and tear down the simulation worker twice.
createRoot(document.getElementById('root')!).render(<App />);
