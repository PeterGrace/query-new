import type { AgentHooks } from 'zidane';
import { extractInferenceErrorMeta, type InferenceErrorMeta } from '@/lib/db/inference-error-meta';
import { recordInferenceError, type RecordInferenceErrorParams } from '@/lib/db/usage-recorder';

type InferenceErrorHookNames =
  | 'stream:retry'
  | 'stream:error'
  | 'context:overflow'
  | 'child:stream:retry'
  | 'child:stream:error';

const WRITE_CAP_MS = 2000;
// Process-wide limits. Promise.race stops waiting but can't cancel an insert, so
// at most MAX_IN_FLIGHT inserts hold pool clients (pool max DB_POOL_MAX, 10); the rest queue.
// A burst (e.g. a gateway reset failing every open stream at once) is queued,
// not dropped. Final rows (what the "captured" check needs) have their own
// queue, served first and bounded separately. Past MAX_QUEUED_RETRY waiting,
// new retry rows are dropped; past MAX_QUEUED_FINAL, new final rows are too.
// Each insert is bounded (~75s) by the pool's checkout and query timeouts, so
// the queue always drains.
const MAX_IN_FLIGHT = 3;
const MAX_QUEUED_RETRY = 200;
const MAX_QUEUED_FINAL = 1000;
let inFlight = 0;
const finalWaiting: Array<() => void> = [];
const retryWaiting: Array<() => void> = [];

async function withSlot(final: boolean, insert: () => Promise<void>): Promise<void> {
  if (inFlight >= MAX_IN_FLIGHT) {
    const queue = final ? finalWaiting : retryWaiting;
    if (queue.length >= (final ? MAX_QUEUED_FINAL : MAX_QUEUED_RETRY)) return;
    await new Promise<void>((resolve) => queue.push(resolve));
  } else {
    inFlight += 1;
  }
  try {
    await insert();
  } catch {
    // recordInferenceError never rejects; this keeps a future recorder change from failing the run.
  } finally {
    const next = finalWaiting.shift() ?? retryWaiting.shift();
    if (next) next();
    else inFlight -= 1;
  }
}

function capped(work: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, WRITE_CAP_MS);
    timer.unref?.();
  });
  return Promise.race([work, cap]).finally(() => clearTimeout(timer));
}

/**
 * zidane hooks that write provider errors to inference_errors: retries and
 * recovered context overflows (final=false) and each turn's terminal failure
 * (final=true). Typed against zidane's own AgentHooks so a renamed hook or
 * payload field fails typecheck; run.ts's inline hooks are untyped.
 *
 * zidane awaits main stream hooks but with no abort signal, so a hook waits at
 * most 2s and inserts are bounded (see withSlot). With a short queue the final
 * row commits before the run is marked failed; under a DB backlog it commits
 * later (the captured check catches up). Rows still queued are in memory only
 * and are lost on a restart, as are sub-agent rows (zidane fires child hooks
 * without waiting). A slow DB delays a retry or cancel by at most 2s.
 *
 * Attempt numbers come from our own per-turn counter: stream:error has none,
 * and context:overflow's `attempt` is its recovery pass, not the stream attempt.
 * Not covered: sub-agent context overflows (zidane doesn't bubble that hook).
 */
export function inferenceErrorHooks(opts: { runId: string; model: string }): Pick<AgentHooks, InferenceErrorHookNames> {
  const nextAttempt = new Map<string, number>();
  const base = { runId: opts.runId, model: opts.model };

  const write = (
    row: Omit<RecordInferenceErrorParams, 'meta' | 'createdAt'> & { err: unknown },
  ): Promise<void> => {
    const { err, ...rest } = row;
    // Extract now so the queue holds plain fields (cloned, so a short slice can't
    // pin a huge provider message) and the timestamp is the error's. A hook that
    // throws would fail the run (zidane rethrows non-timeout hook errors), so an
    // odd error object falls back to a bare row instead.
    let meta: InferenceErrorMeta;
    try {
      meta = structuredClone(extractInferenceErrorMeta(err));
    } catch {
      meta = { statusCode: null, errorType: null, requestId: null, message: 'Unknown error' };
    }
    const params: RecordInferenceErrorParams = { ...rest, meta, createdAt: new Date() };
    return capped(withSlot(params.final, () => recordInferenceError(params)));
  };

  return {
    'stream:retry': (h) => {
      nextAttempt.set(h.turnId, h.nextAttempt);
      return write({ ...base, source: 'main', err: h.err, attempt: h.attempt, final: false });
    },
    'context:overflow': (h) => {
      const attempt = nextAttempt.get(h.turnId) ?? 1;
      nextAttempt.set(h.turnId, attempt + 1);
      return write({ ...base, source: 'main', err: h.err, attempt, final: false });
    },
    'stream:error': (h) => {
      return write({ ...base, source: 'main', err: h.err, attempt: nextAttempt.get(h.turnId) ?? 1, final: true });
    },
    'child:stream:retry': (h) => {
      nextAttempt.set(`${h.childId}:${h.turnId}`, h.nextAttempt);
      return write({ ...base, source: 'subagent', err: h.err, attempt: h.attempt, final: false });
    },
    'child:stream:error': (h) => {
      const key = `${h.childId}:${h.turnId}`;
      return write({ ...base, source: 'subagent', err: h.err, attempt: nextAttempt.get(key) ?? 1, final: true });
    },
  };
}
