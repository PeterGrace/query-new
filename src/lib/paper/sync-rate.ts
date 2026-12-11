// Per process, in memory, like src/lib/auth/rate-window.ts: the bytes each
// user sent to /sync over a sliding window. It only dampens a runaway or
// hostile client; with N replicas a user can send N times the budget.

// Past this many tracked keys, expired ones are swept, so memory stays bounded.
const SWEEP_AT = 10_000;

export interface ByteWindow {
  /**
   * Counts `bytes` against `key`: 0 when they fit the budget, else the ms
   * until they would. A refused request isn't counted.
   */
  take(key: string, bytes: number, now?: number): number;
  /** Forgets everything counted. */
  reset(): void;
}

export function byteWindow(windowMs: number, budget: number): ByteWindow {
  const sent = new Map<string, Array<{ at: number; bytes: number }>>();

  const recent = (key: string, now: number) => {
    const kept = (sent.get(key) ?? []).filter((s) => now - s.at < windowMs);
    if (kept.length > 0) sent.set(key, kept);
    else sent.delete(key);
    return kept;
  };

  return {
    take(key, bytes, now = Date.now()) {
      if (sent.size >= SWEEP_AT) for (const k of [...sent.keys()]) recent(k, now);
      const kept = recent(key, now);
      let total = kept.reduce((n, s) => n + s.bytes, 0);
      if (total + bytes <= budget) {
        kept.push({ at: now, bytes });
        sent.set(key, kept);
        return 0;
      }
      // Until enough of what's counted has left the window.
      for (const s of kept) {
        total -= s.bytes;
        if (total + bytes <= budget) return s.at + windowMs - now;
      }
      return windowMs;
    },
    reset() {
      sent.clear();
    },
  };
}

/** POST /api/papers/[id]/sync, per user: ten of the largest updates a minute; typing is far below it. */
export const syncBytes = byteWindow(60_000, 20 * 1024 * 1024);

/** POST /api/papers/[id]/versions, per user, by the content saved: ten saves of a paper at its 25 MB limit an hour. */
export const versionBytes = byteWindow(60 * 60_000, 250 * 1024 * 1024);

/** POST /api/papers/[id]/duplicate, per user, by the content and images a copy may take: five papers at their 100 MB image limit an hour. */
export const duplicateBytes = byteWindow(60 * 60_000, 500 * 1024 * 1024);
