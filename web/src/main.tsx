import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-semi-condensed/latin-400.css';
import '@fontsource/barlow-semi-condensed/latin-500.css';
import '@fontsource/barlow-semi-condensed/latin-600.css';
import './stile.css';
import { createRoot } from 'react-dom/client';
import { ambiente } from './ambiente.ts';
import { avviaRotte } from './api.ts';
import { App } from './app.tsx';

// Telefoni con iOS prima di 17.4 non hanno Map.groupBy.
Map.groupBy ??= function <K, T>(elementi: Iterable<T>, chiave: (x: T, i: number) => K) {
  const m = new Map<K, T[]>();
  let i = 0;
  for (const x of elementi) { const k = chiave(x, i++), g = m.get(k); if (g) g.push(x); else m.set(k, [x]); }
  return m;
};

avviaRotte();
createRoot(document.getElementById('app')!).render(<App />);
if (ambiente.cronologia && 'serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js');
