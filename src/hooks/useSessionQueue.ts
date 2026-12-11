'use client';

import { useState, useEffect } from 'react';
import type { QueueItem } from '@/app/api/sessions/[id]/queue/route';

export type { QueueItem };

// While the banner shows a run, re-check on this interval. Updates normally
// arrive as queue_updated over the session stream, but that's a single
// best-effort NOTIFY — and the run is marked completed only *after* its `done`
// event, so a refetch triggered by the stream ending can still see "running".
const ACTIVE_POLL_MS = 4000;

export function useSessionQueue(sessionId: string | null, queueVersion: number) {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [pollTick, setPollTick] = useState(0);

  useEffect(() => {
    if (!sessionId) {
      // Defer clearing so we don't setState synchronously in effect body
      const t = setTimeout(() => setItems([]), 0);
      return () => clearTimeout(t);
    }
    fetch(`/api/sessions/${sessionId}/queue`)
      .then((r) => r.json())
      .then((data) => setItems(data.items ?? []))
      .catch(() => {
        // Non-critical
      });
  }, [sessionId, queueVersion, pollTick]);

  const hasActive = items.length > 0;
  useEffect(() => {
    if (!sessionId || !hasActive) return;
    const t = setInterval(() => setPollTick((n) => n + 1), ACTIVE_POLL_MS);
    return () => clearInterval(t);
  }, [sessionId, hasActive]);

  const cancelRun = async (runId: string) => {
    await fetch(`/api/runs/${runId}/cancel`, { method: 'POST' });
    // queue_updated event will arrive via SSE and trigger re-fetch
  };

  return { items, cancelRun };
}
