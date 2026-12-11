import { positiveIntEnv } from './env';

/**
 * Bounds how many `auth_failed` rows one caller can cause.
 *
 * `/mcp` bypasses any auth proxy and may lack an edge rate limit, and the
 * auth-failure audit write happens *before* any per-token rate limiting can —
 * the rate limiter only runs inside a tool call, which an unauthenticated
 * request never reaches. The `looksLikeApiToken` gate in front of it is not the
 * protection it looks like: `query_` plus twenty characters satisfies it, so
 * without this a stranger has an unauthenticated INSERT into a table with no
 * retention policy, one indexed SELECT per request alongside it.
 *
 * Volume is not even the worst of it. The docs sell `auth_failed` rows as what
 * makes a leaked token visible before it is ever used successfully — so anyone
 * holding one can bury their own successful calls under a flood of failures.
 * A signal that an attacker can drown is not a signal.
 *
 * Deliberately in-process rather than in the database: the point is to spend
 * *no* query on a repeat probe, and a dedupe that reads a table first would
 * keep the amplification it exists to remove. The cost is that the budget is
 * per pod, so N replicas admit N times as many rows. That is a bounded multiple
 * of a small number, which is the whole ask — detection needs a few rows per
 * source, not every row.
 */
const WINDOW_MS = positiveIntEnv('MCP_AUTH_FAILURE_WINDOW_MS', 300_000);

/**
 * Rows one address may cause per window.
 *
 * Small on purpose. Repeated failures from one source are one fact, and the
 * second row is worth much less than the first; a caller varying the token
 * every request still gets this many and no more.
 */
const MAX_ROWS_PER_IP = positiveIntEnv('MCP_AUTH_FAILURE_MAX_PER_IP', 5);

/**
 * Cap on tracked addresses, so the throttle cannot become the memory-exhaustion
 * bug it was added to prevent. Expired entries are dropped first; if every
 * entry is live, the ones closest to expiry go.
 */
const MAX_TRACKED_IPS = 10_000;

interface Window {
  resetAt: number;
  recorded: number;
  /** Token hashes already charged in this window, so a retry is free. */
  seen: Set<string>;
}

const windows = new Map<string, Window>();

/**
 * Whether this auth failure should be written to the audit log.
 *
 * Call before doing any database work — a `false` here is meant to cost
 * nothing. `tokenHash`, never the raw token, so a credential cannot leak into
 * a heap dump.
 */
export function shouldRecordAuthFailure(
  ip: string | null,
  tokenHash: string,
  now: number = Date.now(),
): boolean {
  // One shared bucket for callers we cannot attribute. Lumping them together is
  // the conservative choice: an unattributable flood is capped as a whole
  // rather than getting a fresh budget per request.
  const key = ip ?? '__unattributed__';

  let window = windows.get(key);

  if (!window || now >= window.resetAt) {
    if (!window) evictIfFull(now);
    window = { resetAt: now + WINDOW_MS, recorded: 0, seen: new Set() };
    windows.set(key, window);
  }

  // Already charged for this exact credential — a client retrying in a loop is
  // one fact, and it is already recorded.
  if (window.seen.has(tokenHash)) return false;

  if (window.recorded >= MAX_ROWS_PER_IP) return false;

  window.recorded += 1;
  // Only grows while under budget, so it is bounded by MAX_ROWS_PER_IP.
  window.seen.add(tokenHash);

  return true;
}

function evictIfFull(now: number): void {
  if (windows.size < MAX_TRACKED_IPS) return;

  for (const [key, window] of windows) {
    if (now >= window.resetAt) windows.delete(key);
  }

  if (windows.size < MAX_TRACKED_IPS) return;

  // Everything is live: drop whatever expires soonest. Losing the entry only
  // grants that address a fresh budget, which is the safe direction to fail.
  const soonest = [...windows.entries()]
    .sort((a, b) => a[1].resetAt - b[1].resetAt)
    .slice(0, Math.ceil(MAX_TRACKED_IPS / 10));

  for (const [key] of soonest) windows.delete(key);
}

/** Test seam: drops all tracked state. */
export function resetAuthFailureThrottle(): void {
  windows.clear();
}
