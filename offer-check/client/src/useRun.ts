import { useCallback, useEffect, useState } from 'react';
import type { Run } from '../../shared/types.ts';
import { api } from './api.ts';

/** Loads a run and follows it live over server-sent events while it is running. */
export function useRun(id: string | undefined) {
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    setError('');
    setRun((current) => (current?.id === id ? current : null));
    if (!id) return;
    let stopped = false;
    let source: EventSource | undefined;
    api.get(id).then((loaded) => {
      if (stopped) return;
      setRun(loaded);
      if (loaded.status !== 'running') return;
      source = new EventSource(`/api/runs/${encodeURIComponent(id)}/events`);
      source.onmessage = (event) => {
        setError('');
        setRun(JSON.parse(event.data) as Run);
      };
      source.addEventListener('end', () => source!.close());
      source.addEventListener('gone', () => source!.close());
      // The browser reconnects by itself; say so while it does.
      source.onerror = () => {
        if (source!.readyState !== EventSource.CLOSED) setError('Connection lost. Reconnecting…');
        else setError('Live updates stopped. Reload the page to see the latest state.');
      };
    }).catch((err: Error) => !stopped && setError(err.message));
    return () => {
      stopped = true;
      source?.close();
    };
  }, [id, version]);

  return { run, error, reload: useCallback(() => setVersion((v) => v + 1), []) };
}
