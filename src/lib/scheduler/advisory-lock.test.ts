import { describe, expect, it, vi } from 'vitest';
import { advisoryLockKey, withAdvisoryLock } from './advisory-lock';

/**
 * The pool is mocked: what matters here is that lock and unlock go through the
 * same checked-out client and that the client always goes back. The real
 * cross-process exclusion is a Postgres property, checked against a live DB.
 */

function fakePool(opts: { locked: boolean; unlockFails?: boolean }) {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const release = vi.fn();
  const client = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: opts.locked }] };
      if (sql.includes('pg_advisory_unlock') && opts.unlockFails) throw new Error('connection lost');
      return { rows: [{ pg_advisory_unlock: true }] };
    }),
    release,
  };
  const pool = { connect: vi.fn(async () => client) };
  return { pool: pool as never, connect: pool.connect, calls, release };
}

describe('advisoryLockKey', () => {
  it('is stable, a signed 64-bit integer, and distinct per name', () => {
    const a = advisoryLockKey('scheduler:time-saved-job');
    expect(advisoryLockKey('scheduler:time-saved-job')).toBe(a);
    expect(advisoryLockKey('scheduler:scheduled-query:1')).not.toBe(a);
    const n = BigInt(a);
    expect(n >= BigInt('-9223372036854775808') && n <= BigInt('9223372036854775807')).toBe(true);
  });
});

describe('withAdvisoryLock', () => {
  it('runs the job and unlocks on the same client when the lock is acquired', async () => {
    const { pool, connect, calls, release } = fakePool({ locked: true });
    const fn = vi.fn(async () => 42);

    const outcome = await withAdvisoryLock(pool, 'job', fn);

    expect(outcome).toEqual({ acquired: true, result: 42 });
    expect(connect).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledTimes(1);
    const key = advisoryLockKey('job');
    expect(calls).toEqual([
      { sql: expect.stringContaining('pg_try_advisory_lock'), params: [key] },
      { sql: expect.stringContaining('pg_advisory_unlock'), params: [key] },
    ]);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('skips the job without unlocking when another holder has the lock', async () => {
    const { pool, calls, release } = fakePool({ locked: false });
    const fn = vi.fn(async () => 1);

    const outcome = await withAdvisoryLock(pool, 'job', fn);

    expect(outcome).toEqual({ acquired: false });
    expect(fn).not.toHaveBeenCalled();
    expect(calls.some((c) => c.sql.includes('pg_advisory_unlock'))).toBe(false);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('unlocks and releases even when the job throws', async () => {
    const { pool, calls, release } = fakePool({ locked: true });

    await expect(
      withAdvisoryLock(pool, 'job', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(calls.some((c) => c.sql.includes('pg_advisory_unlock'))).toBe(true);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('destroys the client when unlock fails so the lock is not leaked into the pool', async () => {
    const { pool, release } = fakePool({ locked: true, unlockFails: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const outcome = await withAdvisoryLock(pool, 'job', async () => 'done');

    expect(outcome).toEqual({ acquired: true, result: 'done' });
    expect(release).toHaveBeenCalledWith(expect.any(Error));
  });

  it('reports lock result before running the job', async () => {
    for (const locked of [true, false]) {
      const { pool } = fakePool({ locked });
      const order: string[] = [];
      const fn = vi.fn(async () => {
        order.push('fn');
      });

      await withAdvisoryLock(pool, 'job', fn, (acquired) => order.push(`lock:${acquired}`));

      expect(order).toEqual(locked ? ['lock:true', 'fn'] : ['lock:false']);
      expect(fn).toHaveBeenCalledTimes(locked ? 1 : 0);
    }
  });
});
