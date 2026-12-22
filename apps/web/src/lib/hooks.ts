'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, type Info } from './api';

/** Load a resource from the sandbox API; `reload` fetches it again. */
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (path === null) return;
    let live = true;
    api<T>(path)
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(undefined);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tick, ...deps]);
  const loading = path !== null && data === undefined && error === undefined;
  return { data, error, loading, reload, setData };
}

export function useInfo() {
  return useApi<Info>('/control/info');
}
