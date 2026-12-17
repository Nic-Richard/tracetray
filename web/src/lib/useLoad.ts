import { useCallback, useEffect, useState, type DependencyList } from "react";

export interface Loaded<T> {
  data: T | null;
  error: string;
  loading: boolean;
  reload: () => void;
}

interface State<T> {
  deps: DependencyList;
  data: T | null;
  error: string;
  loading: boolean;
}

/** Runs a request when its inputs change and drops answers that arrive after newer requests. */
export function useLoad<T>(load: () => Promise<T> | null, deps: DependencyList): Loaded<T> {
  const [state, setState] = useState<State<T>>({ deps, data: null, error: "", loading: true });
  const [count, setCount] = useState(0);
  const reload = useCallback(() => setCount(n => n + 1), []);
  const matches = (other: DependencyList) => other.length === deps.length && other.every((value, i) => Object.is(value, deps[i]));

  useEffect(() => {
    const request = load();
    if (!request) { setState({ deps, data: null, error: "", loading: false }); return; }
    let cancelled = false;
    setState(last => ({ deps, data: matches(last.deps) ? last.data : null, error: "", loading: true }));
    request
      .then(data => { if (!cancelled) setState({ deps, data, error: "", loading: false }); })
      .catch(err => { if (!cancelled) setState(last => ({ ...last, error: err?.message || "something went wrong", loading: false })); });
    return () => { cancelled = true; };
  }, [...deps, count]);

  return matches(state.deps) ? { data: state.data, error: state.error, loading: state.loading, reload } : { data: null, error: "", loading: true, reload };
}
