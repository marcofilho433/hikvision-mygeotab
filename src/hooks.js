import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { isCancelled } from './api/proxy.js';

export const AddinContext = createContext(null);
export const useAddin = () => useContext(AddinContext);

/** Executa uma carga assíncrona, descarta respostas antigas e expõe loading/erro/recarregar. */
export function useAsync(loader, deps, { enabled = true, keepData = false } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: enabled });
  const requestRef = useRef(0);
  const run = useCallback(async () => {
    const request = ++requestRef.current;
    setState((current) => ({ data: keepData ? current.data : null, error: null, loading: true }));
    try {
      const data = await loader();
      if (request === requestRef.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (request !== requestRef.current || isCancelled(error)) return;
      setState((current) => ({ data: keepData ? current.data : null, error, loading: false }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    if (enabled) run();
    else {
      requestRef.current += 1;
      setState((current) => ({ ...current, loading: false }));
    }
    return () => { requestRef.current += 1; };
  }, [run, enabled]);
  return { ...state, reload: run };
}

/** Repete `callback` a cada `intervalMs` enquanto `enabled`; pausa com a aba oculta. */
export function usePolling(callback, intervalMs, enabled) {
  const saved = useRef(callback);
  saved.current = callback;
  useEffect(() => {
    if (!enabled) return undefined;
    let timer = null;
    const tick = () => {
      if (document.visibilityState === 'visible') saved.current();
      timer = setTimeout(tick, intervalMs);
    };
    timer = setTimeout(tick, intervalMs);
    return () => clearTimeout(timer);
  }, [intervalMs, enabled]);
}

/** Executa uma lista de tarefas em série (respeita o limite de requisições). */
export async function runSequential(items, worker) {
  const results = [];
  for (const item of items) {
    try {
      results.push({ item, value: await worker(item) });
    } catch (error) {
      if (isCancelled(error)) throw error;
      results.push({ item, error });
    }
  }
  return results;
}
