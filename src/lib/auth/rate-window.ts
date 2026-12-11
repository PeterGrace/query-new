// Per process, in memory: a sliding-window count of requests by address and by
// client IP, for limits that only dampen abuse (email-link requests, account
// creation). With N replicas a key can get N times the limit.

// Past this many tracked keys, expired ones are swept, so memory stays bounded.
const SWEEP_AT = 10_000

export interface WindowLimiter {
  /**
   * Counts a request against `email` and `ip` and says whether both were under
   * their limit; a refused request isn't counted. `ip` is null when the request
   * carries none (no proxy in front, as in dev).
   */
  take(email: string, ip: string | null, now?: number): boolean
  /** Forgets every counted request. */
  reset(): void
}

export function windowLimiter(windowMs: number, limits: { perEmail: number; perIp: number }): WindowLimiter {
  const byEmail = new Map<string, number[]>()
  const byIp = new Map<string, number[]>()

  const recent = (hits: Map<string, number[]>, key: string, now: number): number[] => {
    const kept = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
    if (kept.length > 0) hits.set(key, kept)
    else hits.delete(key)
    return kept
  }
  const sweep = (hits: Map<string, number[]>, now: number): void => {
    if (hits.size < SWEEP_AT) return
    for (const key of [...hits.keys()]) recent(hits, key, now)
  }

  return {
    take(email, ip, now = Date.now()) {
      sweep(byEmail, now)
      sweep(byIp, now)
      const emailHits = recent(byEmail, email, now)
      const ipHits = ip ? recent(byIp, ip, now) : []
      if (emailHits.length >= limits.perEmail || ipHits.length >= limits.perIp) return false
      byEmail.set(email, [...emailHits, now])
      if (ip) byIp.set(ip, [...ipHits, now])
      return true
    },
    reset() {
      byEmail.clear()
      byIp.clear()
    },
  }
}
