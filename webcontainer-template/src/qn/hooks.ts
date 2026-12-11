import { useCallback, useEffect, useRef, useState } from 'react';
import { ask as askHost, getContext, onContext, runQuery, type HostContext, type QueryResult } from './bridge';

export interface UseQueryState<Row> {
  data: Row[] | undefined;
  columns: string[];
  loading: boolean;
  error: Error | null;
  truncated: boolean;
  refetch: () => void;
}

/**
 * Run a saved query and keep it in sync with `params`. Re-runs whenever the
 * params change (compared by value, so inline objects are fine).
 *
 *   const { data, loading, error } = useQuery<Row>('monthlyRevenue', { months: 12 });
 */
export function useQuery<Row = Record<string, unknown>>(
  name: string,
  params?: Record<string, unknown>,
  opts: { enabled?: boolean } = {},
): UseQueryState<Row> {
  const enabled = opts.enabled ?? true;
  const key = JSON.stringify(params ?? {});
  const [state, setState] = useState<Omit<UseQueryState<Row>, 'refetch'>>({
    data: undefined,
    columns: [],
    loading: enabled,
    error: null,
    truncated: false,
  });
  const [nonce, setNonce] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    if (!enabled) {
      setState((s) => ({ ...s, loading: false }));
      return;
    }
    const call = ++latest.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    runQuery<Row>(name, JSON.parse(key))
      .then((res: QueryResult<Row>) => {
        if (call !== latest.current) return;
        setState({ data: res.rows, columns: res.columns, loading: false, error: null, truncated: res.truncated });
      })
      .catch((error: Error) => {
        if (call !== latest.current) return;
        setState((s) => ({ ...s, loading: false, error }));
      });
  }, [name, key, enabled, nonce]);

  const refetch = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, refetch };
}

export interface UseAskState {
  ask: (question: string) => Promise<void>;
  answer: string;
  status: string;
  streaming: boolean;
  error: Error | null;
  reset: () => void;
}

/** Ask the workflow's AI analyst and stream the answer into state. */
export function useAsk(): UseAskState {
  const [answer, setAnswer] = useState('');
  const [status, setStatus] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const ask = useCallback(async (question: string) => {
    setAnswer('');
    setStatus('Thinking…');
    setError(null);
    setStreaming(true);
    try {
      const res = await askHost(question, { onDelta: setAnswer, onStatus: setStatus });
      setAnswer(res.text);
    } catch (e) {
      setError(e as Error);
    } finally {
      setStreaming(false);
      setStatus('');
    }
  }, []);

  const reset = useCallback(() => {
    setAnswer('');
    setError(null);
    setStatus('');
  }, []);

  return { ask, answer, status, streaming, error, reset };
}

/** Host context: theme, current viewer, workflow metadata, saved query catalog. */
export function useHost(): HostContext {
  const [ctx, setCtx] = useState<HostContext>(getContext());
  useEffect(() => onContext(setCtx), []);
  return ctx;
}
