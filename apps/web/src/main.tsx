import React, { useCallback, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { ToastContext } from './lib/hooks';
import './index.css';

const qc = new QueryClient({
  defaultOptions: { queries: { retry: (n, e: any) => n < 1 && (e?.status ?? 500) >= 500, refetchOnWindowFocus: true } },
});

function Toasts({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; text: string; tone: 'good' | 'bad' | 'brand' }[]>([]);
  const push = useCallback((text: string, tone: 'good' | 'bad' | 'brand' = 'good') => {
    const id = Date.now() + Math.random();
    // One toast at a time: a new message replaces the old one, so they never stack.
    setToasts([{ id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);
  return (
    <ToastContext.Provider value={{ toasts, push }}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-[60] md:bottom-6 flex flex-col items-center gap-2 px-4" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto max-w-md rounded-md px-4 py-3 text-sm font-medium shadow-e2 ${
              t.tone === 'bad' ? 'bg-neg-700 text-white' : t.tone === 'brand' ? 'bg-brand-700 text-white' : 'bg-pos-700 text-white'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <Toasts>
          <App />
        </Toasts>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
