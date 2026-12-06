// One shared `EventSource` on `/api/events` drives a revalidation token; a bump re-reads every
// mounted resource. SSE replays nothing, so the open after a drop runs one pass at once. Native
// `EventSource` reconnect does not survive a server restart, so every error reopens with backoff.
// `window.__stRevalidationCount` counts passes for the Playwright coalescing tests.

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

const COALESCE_WINDOW_MS = 200;
const BACKOFF_BASE_MS = 500;
const BACKOFF_CAP_MS = 15000;

const TokenContext = createContext(0);

export function LiveUpdatesProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState(0);

  useEffect(() => {
    let disposed = false;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let coalesceTimer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let passes = 0;
    // The page-load open fires no pass: each resource's first fetch covers it.
    let interrupted = false;

    const runPass = (): void => {
      clearTimeout(coalesceTimer);
      setToken(t => t + 1);
      passes += 1;
      (window as unknown as { __stRevalidationCount?: number }).__stRevalidationCount = passes;
    };

    const scheduleReconnect = (): void => {
      if (reconnectTimer !== undefined) return;
      const delay = Math.min(BACKOFF_BASE_MS * 2 ** attempt, BACKOFF_CAP_MS);
      attempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined;
        connect();
      }, delay);
    };

    function connect(): void {
      if (disposed) return;
      source?.close();
      const es = new EventSource('/api/events');
      source = es;
      es.onopen = () => {
        if (disposed) return;
        attempt = 0;
        if (interrupted) {
          interrupted = false;
          runPass();
        }
      };
      es.addEventListener('changed', () => {
        if (disposed) return;
        clearTimeout(coalesceTimer);
        coalesceTimer = setTimeout(runPass, COALESCE_WINDOW_MS);
      });
      es.onerror = () => {
        if (disposed) return;
        interrupted = true;
        es.close();
        if (source === es) source = null;
        scheduleReconnect();
      };
    }

    connect();
    return () => {
      disposed = true;
      clearTimeout(reconnectTimer);
      clearTimeout(coalesceTimer);
      source?.close();
    };
  }, []);

  return <TokenContext.Provider value={token}>{children}</TokenContext.Provider>;
}

/** Outside a provider (`?gallery=1`) it stays `0`, so resources fetch once. */
export function useRevalidationToken(): number {
  return useContext(TokenContext);
}
