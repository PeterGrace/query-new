'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getAppRuntime, unsupportedReason, type RuntimeState } from '@/lib/webcontainer/runtime';
import type { AppFiles, AppQueries, WorkflowAppPayload } from '@/lib/workflow-app/types';

const SCRATCH = '__scratch__';

/**
 * Every page is served with COOP/COEP (next.config.ts), so this should never
 * fire — it's a safety net for a document that somehow isn't isolated (e.g.
 * one loaded before the headers were deployed). Reload to pick the headers
 * up; if the reload didn't help within a few seconds, the browser can't do
 * it (Safari) and we report "unsupported" instead of looping.
 */
function ensureIsolation(): boolean {
  if (typeof window === 'undefined' || window.crossOriginIsolated) return true;
  const key = 'qn-coi-reload-at';
  try {
    const last = Number(sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last > 15_000) {
      sessionStorage.setItem(key, String(Date.now()));
      location.reload();
      return false;
    }
  } catch {
    // Storage blocked: fall through to the unsupported state.
  }
  return true;
}

/** A Code-tab save hit files someone else changed since the edit began. */
export class SaveConflictError extends Error {
  constructor(public readonly paths: string[], message: string) {
    super(message);
    this.name = 'SaveConflictError';
  }
}

export interface WorkflowApp {
  /**
   * The workflow whose app is loaded (null for the builder's blank canvas).
   * Known as soon as the app is — the data bridge keys off this, not off
   * page metadata that may still be loading.
   */
  workflowId: string | null;
  runtime: RuntimeState;
  files: AppFiles;
  queries: AppQueries;
  canEdit: boolean;
  loaded: boolean;
  loadError: string | null;
  /** Re-fetch the app from the server and hot-sync it into the container. */
  refresh: () => Promise<void>;
  /** Rejects with SaveConflictError when a write's `base` is stale (the app is refreshed first). */
  saveFiles: (writes: Array<{ path: string; contents: string; base?: string | null }>, deletes?: string[]) => Promise<void>;
  restart: () => Promise<void>;
  clearErrors: () => void;
  /** The app's post-build health verdict (replaces mid-build errors). */
  reportHealth: (ok: boolean, error: string) => void;
}

/**
 * Mounts a workflow's app into the page's WebContainer and keeps it synced.
 * `workflowId: null` boots a blank scratch app — the builder does this while
 * the user types, so install is done before the first file lands.
 */
export function useWorkflowApp(workflowId: string | null, opts: { enabled?: boolean } = {}): WorkflowApp {
  const enabled = opts.enabled ?? true;
  const runtime = getAppRuntime();
  const [state, setState] = useState<RuntimeState>(runtime.getState());
  const [files, setFiles] = useState<AppFiles>({});
  const [queries, setQueries] = useState<AppQueries>({});
  const [canEdit, setCanEdit] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const idRef = useRef(workflowId);
  // Declared before the load effect so it has run by the time that reads it.
  useEffect(() => {
    idRef.current = workflowId;
  }, [workflowId]);

  useEffect(() => runtime.subscribe(setState), [runtime]);

  const fetchApp = useCallback(async (id: string): Promise<WorkflowAppPayload | null> => {
    const res = await fetch(`/api/workflows/${id}/app`, { cache: 'no-store' });
    if (!res.ok) {
      setLoadError(res.status === 404 ? 'App not found' : `Failed to load app (${res.status})`);
      return null;
    }
    const payload = (await res.json()) as WorkflowAppPayload;
    if (idRef.current !== id) return null;
    setFiles(payload.files);
    setQueries(payload.queries);
    setCanEdit(payload.canEdit);
    setLoadError(null);
    setLoaded(true);
    return payload;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (!ensureIsolation()) return;
    if (unsupportedReason()) {
      void runtime.start(workflowId ?? SCRATCH, {}).catch(() => {});
      return;
    }
    let cancelled = false;
    (async () => {
      if (!workflowId) {
        // A new app: always a blank canvas, even if another app is loaded.
        setFiles({});
        setQueries({});
        setLoaded(true);
        await runtime.start(SCRATCH, {});
        return;
      }
      const payload = await fetchApp(workflowId);
      if (cancelled || !payload) return;
      // The blank canvas the builder booted becomes this app — no remount.
      if (runtime.currentKey === SCRATCH) runtime.adopt(workflowId);
      await runtime.start(workflowId, payload.files);
    })().catch((err) => {
      if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      cancelled = true;
    };
  }, [workflowId, enabled, runtime, fetchApp]);

  const refresh = useCallback(async () => {
    const id = idRef.current;
    if (!id) return;
    const payload = await fetchApp(id);
    if (payload) await runtime.sync(payload.files);
  }, [fetchApp, runtime]);

  const saveFiles = useCallback(
    async (writes: Array<{ path: string; contents: string; base?: string | null }>, deletes: string[] = []) => {
      const id = idRef.current;
      if (!id) throw new Error('Create the workflow before editing its app');
      const res = await fetch(`/api/workflows/${id}/app`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: writes, delete: deletes }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string; conflicts?: string[] };
        if (res.status === 409) {
          // Pull in the newer version so the editor can show what changed.
          await refresh();
          throw new SaveConflictError(err.conflicts ?? [], err.error || 'Changed since you started editing');
        }
        throw new Error(err.error || 'Failed to save');
      }
      await refresh();
    },
    [refresh],
  );

  const restart = useCallback(() => runtime.restart(), [runtime]);
  const clearErrors = useCallback(() => runtime.clearErrors(), [runtime]);
  const reportHealth = useCallback((ok: boolean, error: string) => runtime.setHealth(ok, error), [runtime]);

  return { workflowId, runtime: state, files, queries, canEdit, loaded, loadError, refresh, saveFiles, restart, clearErrors, reportHealth };
}
