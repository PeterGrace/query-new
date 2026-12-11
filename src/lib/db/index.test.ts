import { describe, expect, it, vi } from 'vitest';

/**
 * The shared pool must bound every query and every checkout: run events are
 * written one at a time (commit order = seq order), so a single hung insert
 * or pool.connect() would otherwise stall every later event of the run,
 * including failRun's terminal ones.
 */

const poolOptions: Record<string, unknown>[] = [];

vi.mock('pg', () => {
  class Pool {
    constructor(options: Record<string, unknown>) {
      poolOptions.push(options);
    }
  }
  return { default: { Pool } };
});

vi.mock('drizzle-orm/node-postgres', () => ({ drizzle: () => ({}) }));

const { getPool, getLockPool, dbPoolSizes } = await import('./index');
const { RlsPool } = await import('./rls');
const { PgPreparedQuery } = await import('drizzle-orm/pg-core');

describe('getPool', () => {
  it('bounds statements, client-side waits and connection checkout', () => {
    getPool();

    expect(poolOptions[0]).toMatchObject({
      statement_timeout: 60_000,
      query_timeout: 65_000,
      connectionTimeoutMillis: 10_000,
    });
  });

  // DB_RLS=off must leave the database untouched: the stock pool, no scoping
  // and so no extra statement or transaction (src/lib/db/rls.ts).
  it('is the stock pool unless DB_RLS=enforce', () => {
    globalThis._pgPool = undefined;
    expect(getPool()).not.toBeInstanceOf(RlsPool);

    globalThis._pgPool = undefined;
    vi.stubEnv('DB_RLS', 'enforce');
    try {
      expect(getPool()).toBeInstanceOf(RlsPool);
    } finally {
      vi.unstubAllEnvs();
      globalThis._pgPool = undefined;
    }
  });
});

describe('dbPoolSizes', () => {
  it("keeps today's sizes when DB_POOL_MAX and DB_LOCK_POOL_MAX are unset or blank", () => {
    expect(dbPoolSizes({})).toEqual({ app: 10, lock: 20 });
    expect(dbPoolSizes({ DB_POOL_MAX: '', DB_LOCK_POOL_MAX: '  ' })).toEqual({ app: 10, lock: 20 });
  });

  it('reads each size on its own', () => {
    expect(dbPoolSizes({ DB_POOL_MAX: '4' })).toEqual({ app: 4, lock: 20 });
    expect(dbPoolSizes({ DB_LOCK_POOL_MAX: '6' })).toEqual({ app: 10, lock: 6 });
    expect(dbPoolSizes({ DB_POOL_MAX: '2', DB_LOCK_POOL_MAX: '2' })).toEqual({ app: 2, lock: 2 });
  });

  // The org-deletion pass holds a lock connection while purgeOrgNow checks out a second.
  it('refuses a lock pool of 1', () => {
    expect(() => dbPoolSizes({ DB_LOCK_POOL_MAX: '1' })).toThrow('DB_LOCK_POOL_MAX must be an integer of at least 2, got "1"');
  });

  // createCaseRun and notifyEvalRegressions query through db inside a db.transaction.
  it('refuses an app pool of 1', () => {
    expect(() => dbPoolSizes({ DB_POOL_MAX: '1' })).toThrow('DB_POOL_MAX must be an integer of at least 2, got "1"');
  });

  // A typo must stop the start, not quietly give a default the database's
  // max_connections may not have room for.
  it.each(['0', '-5', '2.5', 'ten', 'NaN', 'Infinity', '10 connections'])('refuses %j', (raw) => {
    expect(() => dbPoolSizes({ DB_POOL_MAX: raw })).toThrow(`DB_POOL_MAX must be an integer of at least 2, got ${JSON.stringify(raw)}`);
    expect(() => dbPoolSizes({ DB_LOCK_POOL_MAX: raw })).toThrow(`DB_LOCK_POOL_MAX must be an integer of at least 2, got ${JSON.stringify(raw)}`);
  });

  it('sizes the app and lock pools from the env', () => {
    globalThis._pgPool = undefined;
    globalThis._pgLockPool = undefined;
    poolOptions.length = 0;
    vi.stubEnv('DB_POOL_MAX', '3');
    vi.stubEnv('DB_LOCK_POOL_MAX', '5');
    try {
      getPool();
      getLockPool();
      expect(poolOptions.map((o) => o.max)).toEqual([3, 5]);
    } finally {
      vi.unstubAllEnvs();
      globalThis._pgPool = undefined;
      globalThis._pgLockPool = undefined;
    }
  });

  it('checks DB_LOCK_POOL_MAX when the app pool is made, at import, not at the first lock', () => {
    globalThis._pgPool = undefined;
    vi.stubEnv('DB_LOCK_POOL_MAX', 'twenty');
    try {
      expect(() => getPool()).toThrow('DB_LOCK_POOL_MAX must be an integer of at least 2, got "twenty"');
    } finally {
      vi.unstubAllEnvs();
      globalThis._pgPool = undefined;
    }
  });
});

describe('db', () => {
  // A failed query's params (emails, …) stay out of the server log (src/lib/db/query-error-redaction.ts).
  it('redacts query errors before anyone can log them', () => {
    expect(Object.getOwnPropertySymbols(PgPreparedQuery.prototype)).toContain(Symbol.for('query.new.queryErrorRedacted'));
  });
});
