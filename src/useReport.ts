import { useEffect, useRef, useState } from "react";
import type { Report } from "../server/domain";
import { api } from "./api";
export function useReport(id: string | undefined) {
  const cache = useRef(new Map<string, Report>()),
    [state, setState] = useState<{
      id?: string;
      report?: Report;
      error?: string;
    }>({}),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!id) {
      setState({});
      return;
    }
    const saved = cache.current.get(id);
    if (saved) {
      setState({ id, report: saved });
      return;
    }
    let cancelled = false;
    setState({ id });
    api<Report>("/reports/" + encodeURIComponent(id))
      .then((report) => {
        if (cancelled) return;
        cache.current.set(id, report);
        if (cache.current.size > 6)
          cache.current.delete(cache.current.keys().next().value!);
        setState({ id, report });
      })
      .catch((e) => {
        if (!cancelled) setState({ id, error: (e as Error).message });
      });
    return () => {
      cancelled = true;
    };
  }, [id, retry]);
  return {
    report: id && state.id === id ? state.report : undefined,
    loading: !!id && (state.id !== id || (!state.report && !state.error)),
    error: id && state.id === id ? state.error : undefined,
    retry: () => {
      if (id) cache.current.delete(id);
      setRetry((r) => r + 1);
    },
  };
}
