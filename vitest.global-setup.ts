/**
 * Runs once in the main vitest process, before any worker starts. TZ is pinned
 * here rather than per file so no test's result depends on the host's zone.
 * A test that needs another server zone can vi.stubEnv('TZ', …): Node applies
 * it in the default forks pool, but ignores a changed process.env.TZ outside
 * the main thread, so under --pool=threads the stub has no effect.
 */
export default function setup(): void {
  process.env.TZ = 'UTC';
}
