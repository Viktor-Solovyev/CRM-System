import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";

export function useApiResource(path, revision = 0) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(null);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ path, attempt, revision, data, error: null });
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setState((previous) => ({
            path,
            attempt,
            revision,
            data: previous?.path === path ? previous.data : null,
            error,
          }));
        }
      });
    return () => controller.abort();
  }, [path, attempt, revision]);

  const current = path && state?.path === path ? state : null;
  const currentAttempt = current?.attempt === attempt && current?.revision === revision;
  return {
    data: current?.data ?? null,
    error: currentAttempt ? current.error : null,
    loading: Boolean(path && !currentAttempt),
    reload,
  };
}
