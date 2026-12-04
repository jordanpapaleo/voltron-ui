// Loads data for one workspace (and key, e.g. a folder) and never shows it for
// another: a response that arrives after the scope or key changed is dropped.
// `refreshKey` changing reloads, at most once per `minRefreshMs`.
import { useCallback, useEffect, useRef, useState } from "react";

export function useScopedLoad<T>(
  scopeId: string,
  key: string,
  load: () => Promise<T>,
  { refreshKey, minRefreshMs = 0 }: { refreshKey?: unknown; minRefreshMs?: number } = {},
) {
  const [state, setState] = useState<{ id: string; key: string; data: T } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const current = useRef({ scopeId, key });
  current.current = { scopeId, key };
  const loadRef = useRef(load);
  loadRef.current = load;
  const latest = useRef(0);
  const lastLoad = useRef(0);

  const reload = useCallback(() => {
    const { scopeId: id, key: k } = current.current;
    const request = ++latest.current;
    lastLoad.current = Date.now();
    const isLatest = () =>
      request === latest.current && current.current.scopeId === id && current.current.key === k;
    loadRef
      .current()
      .then((data) => {
        if (!isLatest()) return;
        setState({ id, key: k, data });
        setError(null);
      })
      .catch((e) => {
        if (isLatest()) setError(e);
      });
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload when the scope or key changes
  useEffect(() => {
    setError(null);
    reload();
  }, [scopeId, key, reload]);

  const seenRefresh = useRef(refreshKey);
  useEffect(() => {
    if (Object.is(seenRefresh.current, refreshKey)) return;
    seenRefresh.current = refreshKey;
    if (Date.now() - lastLoad.current < minRefreshMs) return;
    reload();
  }, [refreshKey, minRefreshMs, reload]);

  const data = state && state.id === scopeId && state.key === key ? state.data : null;
  return { data, error, reload };
}
