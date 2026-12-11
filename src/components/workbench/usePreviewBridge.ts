'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { useBranding } from '@/hooks/useBranding';
import { useTheme } from '@/hooks/useTheme';
import { createAskClient } from '@/lib/workflow-app/ask-client';
import { appThemeTokens, parseAppMessage, type HostContextPayload, type HostToAppMessage } from '@/lib/workflow-app/bridge-protocol';
import type { AppQueries } from '@/lib/workflow-app/types';

interface BridgeOptions {
  iframe: HTMLIFrameElement | null;
  previewUrl: string | null;
  /** Keys data + ask requests. From the app loader, available immediately. */
  workflowId: string | null;
  /** Display metadata for the app's context; may arrive after workflowId. */
  workflow: { id: string; name: string; description: string | null } | null;
  queries: AppQueries;
  /** The builder is writing files: the app should hold its last good state. */
  building: boolean;
  /** App files to health-check once a build (or any file change) settles. */
  files: string[];
  /** Bumped whenever files sync into the container. */
  revision: number;
  onHealth: (ok: boolean, error: string) => void;
  /** Editors' views refresh the Apps-list thumbnail after healthy builds. */
  saveThumbnail: boolean;
  /**
   * The app called openInChat. `sessionUrl` is the chat session its asks ran
   * in, when there has been one; hosts open it (the answer is already there)
   * or else pre-fill `question` — they never send it, so an app calling this on
   * mount can't queue runs.
   */
  onOpenChat?: (question: string, sessionUrl: string | null) => void;
}

/**
 * Host half of the app bridge (see bridge-protocol.ts). Accepts messages only
 * from the preview iframe's window *and* origin, and posts replies only to
 * that origin.
 */
export function usePreviewBridge({ iframe, previewUrl, workflowId, workflow, queries, building, files, revision, onHealth, saveThumbnail, onOpenChat }: BridgeOptions) {
  const [pendingAsk, setPendingAsk] = useState<{ question: string; decide: (approved: boolean) => void } | null>(null);
  const { user } = useAuth();
  const { resolvedTheme: theme } = useTheme();
  const brandTheme = useBranding().theme;
  const tokens = useMemo(() => appThemeTokens(brandTheme), [brandTheme]);
  const askClient = useMemo(() => (workflowId ? createAskClient(workflowId) : null), [workflowId]);
  const origin = useMemo(() => {
    try {
      return previewUrl ? new URL(previewUrl).origin : null;
    } catch {
      return null;
    }
  }, [previewUrl]);

  const context: HostContextPayload = useMemo(
    () => ({
      theme,
      tokens,
      user: user?.email ? { email: user.email, name: user.name ?? user.email.split('@')[0] } : null,
      workflow,
      queries: Object.fromEntries(
        Object.entries(queries).map(([name, q]) => [name, { description: q.description, params: q.params, columns: q.columns }]),
      ),
    }),
    [theme, tokens, user?.email, user?.name, workflow, queries],
  );

  // Latest values for the long-lived message listener.
  const filesKey = files.join('\n');
  const live = useRef({ context, askClient, workflowId, onOpenChat, onHealth, building, filesKey, saveThumbnail });
  live.current = { context, askClient, workflowId, onOpenChat, onHealth, building, filesKey, saveThumbnail };
  const lastThumbnail = useRef<string | null>(null);

  const post = useRef<(msg: HostToAppMessage) => void>(() => {});
  post.current = (msg) => {
    if (iframe?.contentWindow && origin) iframe.contentWindow.postMessage(msg, origin);
  };

  // Push context whenever it changes (theme toggle, new queries, …).
  useEffect(() => {
    post.current({ qn: 1, kind: 'context', context });
  }, [context, origin]);

  // Build state. While building, the app holds its last good render. Once
  // idle — after a build, a Code-tab save, or first load — give Vite a
  // moment to settle, then have the app health-check every file.
  useEffect(() => {
    if (building) {
      post.current({ qn: 1, kind: 'build', active: true, files: [] });
      return;
    }
    const t = setTimeout(() => {
      post.current({ qn: 1, kind: 'build', active: false, files: filesKey ? filesKey.split('\n') : [], thumbnail: saveThumbnail && !!filesKey });
    }, 1500);
    return () => clearTimeout(t);
  }, [building, filesKey, revision, origin, saveThumbnail]);

  useEffect(() => {
    if (!iframe || !origin) return;
    const controllers = new Set<AbortController>();
    // The bridge posts 'hello' at module evaluation, usually before the
    // iframe's load event, so load alone can't mark a new document.
    let loaded = false;
    let helloSinceLoad = false;

    const onMessage = async (event: MessageEvent) => {
      if (event.source !== iframe.contentWindow || event.origin !== origin) return;
      const msg = parseAppMessage(event.data);
      if (!msg) return;
      const { context: ctx, askClient: asker, workflowId: wfId } = live.current;

      switch (msg.kind) {
        case 'hello': {
          // A new document: asks still pending belong to the one it replaced.
          abortAsks();
          loaded = true;
          helloSinceLoad = true;
          post.current({ qn: 1, kind: 'context', context: ctx });
          // A (re)loaded app starts with no build state; tell it.
          const { building: b, filesKey: fk, saveThumbnail: st } = live.current;
          post.current({ qn: 1, kind: 'build', active: b, files: b || !fk ? [] : fk.split('\n'), thumbnail: st && !b && !!fk });
          return;
        }
        case 'health':
          if (!live.current.building) live.current.onHealth(msg.ok, msg.error);
          return;
        case 'thumbnail': {
          if (!wfId || !live.current.saveThumbnail || msg.dataUrl === lastThumbnail.current) return;
          lastThumbnail.current = msg.dataUrl;
          void fetch(`/api/workflows/${wfId}/thumbnail`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ thumbnail: msg.dataUrl }),
          }).catch(() => {});
          return;
        }
        case 'toast':
          (msg.tone === 'error' ? toast.error : msg.tone === 'success' ? toast.success : toast)(msg.message);
          return;
        case 'open-chat': {
          const sid = asker?.sessionId;
          live.current.onOpenChat?.(msg.question, wfId && sid ? `/workflows/${wfId}/${sid}?view=chat` : null);
          return;
        }
        case 'query': {
          if (!wfId) {
            post.current({ qn: 1, kind: 'result', id: msg.id, ok: false, error: 'This app has no saved queries yet.' });
            return;
          }
          try {
            const res = await fetch(`/api/workflows/${wfId}/app/query`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: msg.name, params: msg.params }),
            });
            const data = await res.json().catch(() => ({ error: 'Invalid response' }));
            if (!res.ok) post.current({ qn: 1, kind: 'result', id: msg.id, ok: false, error: data.error ?? `Query failed (${res.status})` });
            else post.current({ qn: 1, kind: 'result', id: msg.id, ok: true, data });
          } catch (err) {
            post.current({ qn: 1, kind: 'result', id: msg.id, ok: false, error: err instanceof Error ? err.message : 'Query failed' });
          }
          return;
        }
        case 'ask': {
          if (!loaded) {
            post.current({ qn: 1, kind: 'result', id: msg.id, ok: false, error: 'The app is still loading.' });
            return;
          }
          if (!asker) {
            post.current({ qn: 1, kind: 'result', id: msg.id, ok: false, error: 'Save the workflow before asking its agent.' });
            return;
          }
          if (controllers.size) {
            post.current({ qn: 1, kind: 'result', id: msg.id, ok: false, error: 'Another app question is awaiting approval or running.' });
            return;
          }
          const ctrl = new AbortController();
          controllers.add(ctrl);
          try {
            // Only the host can approve; iframe messages and user activation are not consent.
            const approved = await new Promise<boolean>((resolve) => {
              let settled = false;
              const decide = (allow: boolean) => {
                if (settled) return;
                settled = true;
                ctrl.signal.removeEventListener('abort', cancel);
                setPendingAsk(null);
                resolve(allow);
              };
              const cancel = () => decide(false);
              ctrl.signal.addEventListener('abort', cancel, { once: true });
              setPendingAsk({ question: msg.question, decide });
            });
            if (ctrl.signal.aborted) return;
            if (!approved) {
              post.current({ qn: 1, kind: 'result', id: msg.id, ok: false, error: 'App question declined.' });
              return;
            }
            const result = await asker.ask(msg.question, {
              signal: ctrl.signal,
              onDelta: (text) => !ctrl.signal.aborted && post.current({ qn: 1, kind: 'delta', id: msg.id, text }),
              onStatus: (status) => !ctrl.signal.aborted && post.current({ qn: 1, kind: 'status', id: msg.id, status }),
            });
            if (!ctrl.signal.aborted) post.current({ qn: 1, kind: 'result', id: msg.id, ok: true, data: result });
          } catch (err) {
            if (ctrl.signal.aborted) return;
            post.current({ qn: 1, kind: 'result', id: msg.id, ok: false, error: err instanceof Error ? err.message : 'Ask failed' });
          } finally {
            controllers.delete(ctrl);
          }
          return;
        }
      }
    };

    const abortAsks = () => controllers.forEach((c) => c.abort());
    const onLoad = () => {
      // No hello since the previous load: this document has no bridge (yet).
      if (!helloSinceLoad) {
        loaded = false;
        abortAsks();
      }
      helloSinceLoad = false;
    };
    iframe.addEventListener('load', onLoad);
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      iframe.removeEventListener('load', onLoad);
      abortAsks();
    };
  }, [iframe, origin, workflowId]);

  return pendingAsk;
}
