import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import type { BracketState } from '../../shared/types';

/**
 * Loads a bracket and keeps it live: the server pushes a version number over SSE whenever
 * anything changes, and we re-fetch our own (permission-filtered) view.
 */
export function useBracket(stateUrl: string | null, eventsUrl: string | null) {
  const [state, setState] = useState<BracketState | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [live, setLive] = useState(false);
  const versionRef = useRef(0);
  const inflight = useRef<Promise<void> | null>(null);
  const again = useRef(false);

  const load = useCallback(async () => {
    if (!stateUrl) return;
    if (inflight.current) {
      again.current = true;
      return inflight.current;
    }
    inflight.current = (async () => {
      try {
        const s = await api.get<BracketState>(stateUrl);
        versionRef.current = s.version;
        setState(s);
        setError(null);
      } catch (e) {
        setError(e as ApiError);
      } finally {
        inflight.current = null;
        if (again.current) {
          again.current = false;
          void load();
        }
      }
    })();
    return inflight.current;
  }, [stateUrl]);

  useEffect(() => {
    setState(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (!eventsUrl || typeof EventSource === 'undefined') return;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const open = () => {
      es = new EventSource(eventsUrl);
      es.addEventListener('version', (ev) => {
        const v = JSON.parse((ev as MessageEvent).data).version as number;
        if (v !== versionRef.current) void load();
      });
      es.onopen = () => setLive(true);
      es.onerror = () => {
        setLive(false);
        if (es?.readyState === EventSource.CLOSED) {
          es.close();
          retry = setTimeout(open, 4000);
        }
      };
    };
    open();
    // iOS pauses background tabs: catch up when the app comes back.
    const onVis = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onVis);
    // Fallback poll in case a proxy buffers the event stream.
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 30000);
    return () => {
      es?.close();
      if (retry) clearTimeout(retry);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onVis);
    };
  }, [eventsUrl, load]);

  return { state, error, live, reload: load };
}
