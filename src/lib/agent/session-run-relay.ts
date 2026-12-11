export interface RelayedRunEvent {
  seq: number;
  type: string;
  data: unknown;
}

export interface SessionRunRelayDeps {
  fetchEventsAfter: (runId: string, afterSeq: number) => Promise<RelayedRunEvent[]>;
  getRunMessage: (runId: string) => Promise<{ content: string; senderEmail: string } | null>;
  send: (event: Record<string, unknown>) => void;
  /** Whether the client may still view the session; asked before anything is relayed. */
  canView: () => Promise<boolean>;
  /** Called once, the first time canView says no; nothing is relayed after it. */
  onAccessLost: () => void;
}

/**
 * `check`, its answer reused for `ttlMs`. A check that throws is not reused,
 * so the next call asks again. `seed` is an answer already known now (e.g. the
 * connect-time check), reused like one `check` returned.
 */
export function cachedCheck(
  check: () => Promise<boolean>,
  ttlMs: number,
  { now = Date.now, seed }: { now?: () => number; seed?: boolean } = {},
): () => Promise<boolean> {
  let last: { at: number; answer: Promise<boolean> } | null =
    seed === undefined ? null : { at: now(), answer: Promise.resolve(seed) };
  return () => {
    if (!last || now() - last.at >= ttlMs) {
      const entry = { at: now(), answer: check() };
      last = entry;
      entry.answer.catch(() => {
        if (last === entry) last = null;
      });
    }
    return last.answer;
  };
}

/**
 * Forwards a session's run events to one `/api/sessions/[id]/stream` client:
 * `catchUp` replays a run already in progress, `onRunNotify` relays whatever
 * a pg_notify says is new.
 *
 * Both paths go through one drain per run, serialized, with a shared seq
 * cursor. Without that, the catch-up replay left the cursor at 0 (the next
 * notify resent everything), and overlapping notifies each read from the
 * same cursor and sent the same rows twice.
 *
 * Access is checked at connect only, and a stream lives up to maxDuration, so
 * every relay re-asks `canView` first: someone removed from the session, or
 * a session made private, stops receiving runs (prompt, sender, results).
 */
export function createSessionRunRelay({ fetchEventsAfter, getRunMessage, send, canView, onAccessLost }: SessionRunRelayDeps) {
  const lastRunEventSeq = new Map<string, number>();
  const announced = new Set<string>();
  /** Runs whose `done` was sent; a resync must not replay them from the start. */
  const finished = new Set<string>();
  const drains = new Map<string, Promise<void>>();
  let accessLost = false;

  async function mayRelay(): Promise<boolean> {
    if (accessLost) return false;
    if (await canView()) return true;
    // Drains of different runs await canView concurrently; only the first denial reports.
    if (!accessLost) {
      accessLost = true;
      onAccessLost();
    }
    return false;
  }

  async function announce(runId: string): Promise<void> {
    if (announced.has(runId)) return;
    const runMsg = await getRunMessage(runId);
    // Only once sent, so a lookup that throws is retried. Drains are serialized
    // per run, so this can't announce twice.
    announced.add(runId);
    send({ type: 'run_started', runId, message: runMsg?.content, senderEmail: runMsg?.senderEmail });
  }

  async function drainOnce(runId: string): Promise<void> {
    const lastSeq = lastRunEventSeq.get(runId) ?? 0;
    for (const event of await fetchEventsAfter(runId, lastSeq)) {
      // A run that started after this client connected announces itself here
      if (event.seq === 1) await announce(runId);

      send({ type: 'run_event', runId, seq: event.seq, event: event.data });
      // Only once sent, so a drain that throws before it retries this event.
      lastRunEventSeq.set(runId, event.seq);

      if (event.type === 'done') {
        lastRunEventSeq.delete(runId);
        announced.delete(runId);
        finished.add(runId);
      }
    }
  }

  function enqueue(runId: string, task: () => Promise<void>): Promise<void> {
    const previous = drains.get(runId) ?? Promise.resolve();
    const attempt = async () => {
      // Checked when the task runs, not when queued: a drain queued ahead of it
      // may have sent `done`, which clears the cursor, so it would replay from 0.
      if (finished.has(runId)) return;
      if (await mayRelay()) await task();
    };
    // A throw leaves the cursor where it was, so the next notify would resend
    // what was missed, but a run's last notify (`done`) has no next one. The
    // retry runs at once, so it covers a one-off query failure, not a DB outage;
    // a second throw rejects to the caller.
    const next = previous.then(() => attempt().catch(attempt));
    const settled = next.catch(() => {});
    drains.set(runId, settled);
    void settled.then(() => {
      if (drains.get(runId) === settled) drains.delete(runId);
    });
    return next;
  }

  function onRunNotify(runId: string): Promise<void> {
    return enqueue(runId, () => drainOnce(runId));
  }

  function catchUp(runId: string): Promise<void> {
    // Announce before any event, and even before the run has emitted one, so
    // late joiners see it running. Queued with the drain so a notify landing
    // mid-catch-up can't send an event ahead of run_started.
    return enqueue(runId, async () => {
      await announce(runId);
      await drainOnce(runId);
    });
  }

  /**
   * After pg_notify was down, so notifies may be lost: catches up every run
   * this stream is following, plus `runIds` (those started since it opened, or
   * running now), each from its own cursor. Runs whose `done` was already
   * sent are skipped. One run at a time, in order: clients follow one run's
   * events at a time.
   */
  async function resync(runIds: string[]): Promise<void> {
    for (const runId of new Set([...announced, ...lastRunEventSeq.keys(), ...runIds])) {
      if (!finished.has(runId)) await catchUp(runId);
    }
  }

  return { catchUp, onRunNotify, resync };
}
