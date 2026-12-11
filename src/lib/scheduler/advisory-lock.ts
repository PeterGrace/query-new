import { createHash } from 'node:crypto';
import type pg from 'pg';

/**
 * Stable signed 64-bit advisory-lock key for a job name: the first 8 bytes of
 * its SHA-256. Not Postgres' `hashtext()`, which is internal and not promised
 * to be stable across major versions — two replicas on either side of an
 * upgrade would then disagree on the key.
 */
export function advisoryLockKey(name: string): string {
  return createHash('sha256').update(name).digest().readBigInt64BE(0).toString();
}

export type AdvisoryLockOutcome<T> = { acquired: true; result: T } | { acquired: false };

/**
 * Run `fn` only if this process wins the session-level advisory lock for
 * `name`; otherwise skip it. This is what keeps a second replica from running
 * the same scheduled job at the same time.
 *
 * Session-level locks belong to a connection, so acquire and release happen on
 * one client checked out for the whole run — through the pool's `query()`
 * they could land on different connections, and the lock would leak into the
 * pool. If the unlock fails the client is destroyed rather than returned:
 * closing the connection is what frees the lock server-side.
 *
 * The lock is only as durable as that connection: if it drops mid-run the
 * server releases the lock while `fn` keeps going, so jobs must stay
 * idempotent at the row level too.
 *
 * `onLockResult` is called once, right after the lock attempt and before `fn`.
 */
export async function withAdvisoryLock<T>(
  pool: Pick<pg.Pool, 'connect'>,
  name: string,
  fn: () => Promise<T>,
  onLockResult?: (acquired: boolean) => void,
): Promise<AdvisoryLockOutcome<T>> {
  const key = advisoryLockKey(name);
  const client = await pool.connect();
  let acquired = false;
  let releaseError: Error | undefined;
  try {
    const res = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1::bigint) AS locked',
      [key],
    );
    acquired = res.rows[0]?.locked === true;
    onLockResult?.(acquired);
    if (!acquired) return { acquired: false };
    return { acquired: true, result: await fn() };
  } finally {
    if (acquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1::bigint)', [key]);
      } catch (error) {
        releaseError = error instanceof Error ? error : new Error(String(error));
        console.error(`[scheduler] Failed to release advisory lock "${name}":`, releaseError.message);
      }
    }
    client.release(releaseError);
  }
}
