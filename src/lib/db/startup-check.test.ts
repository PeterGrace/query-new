import { beforeEach, describe, expect, it, vi } from 'vitest';

const pool = vi.hoisted(() => ({ throws: null as Error | null, query: vi.fn() }));
vi.mock('./index', () => ({
  getPool: () => {
    if (pool.throws) throw pool.throws;
    return { query: pool.query };
  },
}));

const { appDatabaseAddress, checkAppDatabaseAtStartup } = await import('./startup-check');

const LOCAL = { DATABASE_HOST: 'localhost', DATABASE_PORT: '5432' };
const REMOTE = { DATABASE_URL: 'postgres://app:s3cret@db.example.com:5432/querynew' };
const SETUP = ' Setup: README, "Local development".';

const failing = (error: unknown) => vi.fn(async () => { throw error; });
const withCode = (message: string, code: string) => Object.assign(new Error(message), { code });

async function check(env: Record<string, string | undefined>, query?: (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>) {
  const log = vi.fn();
  const state = await checkAppDatabaseAtStartup({ env, query, log });
  return { state, line: log.mock.calls.length === 1 ? (log.mock.calls[0][0] as string) : log.mock.calls };
}

beforeEach(() => {
  pool.throws = null;
  pool.query.mockReset();
});

describe('appDatabaseAddress', () => {
  it('reads DATABASE_HOST and DATABASE_PORT, defaulting to localhost:5432', () => {
    expect(appDatabaseAddress({ DATABASE_HOST: 'db.internal', DATABASE_PORT: '6543' })).toEqual({ host: 'db.internal', port: '6543' });
    expect(appDatabaseAddress({})).toEqual({ host: 'localhost', port: '5432' });
  });

  it('takes host and port from DATABASE_URL, never its credentials', () => {
    const address = appDatabaseAddress({ ...REMOTE, DATABASE_HOST: 'ignored' });
    expect(address).toEqual({ host: 'db.example.com', port: '5432' });
    expect(JSON.stringify(address)).not.toContain('s3cret');
    expect(appDatabaseAddress({ DATABASE_URL: 'postgres://u:p@[::1]/d' })).toEqual({ host: '::1', port: '5432' });
    expect(appDatabaseAddress({ DATABASE_URL: 'not a url' })).toBeNull();
  });
});

describe('checkAppDatabaseAtStartup', () => {
  it('logs nothing when the schema is there, querying through the app pool', async () => {
    pool.query.mockResolvedValue({ rows: [{ ready: true }] });
    expect(await check(LOCAL)).toEqual({ state: 'ready', line: [] });
    expect(pool.query).toHaveBeenCalledWith("select to_regclass('app.org_config_versions') is not null as ready");
  });

  it('says to run db:push when the database answers but has no tables', async () => {
    expect(await check(LOCAL, vi.fn(async () => ({ rows: [{ ready: false }] })))).toEqual({
      state: 'no-schema',
      line: `[db] The app database at localhost:5432 has no tables yet: run npm run db:push (local development) or npm run db:migrate, then restart.${SETUP}`,
    });
  });

  it('calls a pool that fails to load a settings problem, not an unreachable database', async () => {
    pool.throws = new Error('DB_POOL_MAX must be an integer of at least 2, got "x"');
    expect(await check(LOCAL)).toEqual({
      state: 'misconfigured',
      line: '[db] The app database settings are invalid: DB_POOL_MAX must be an integer of at least 2, got "x"',
    });
  });

  it('asks whether Postgres is running when a local one refuses the connection', async () => {
    expect(await check(LOCAL, failing(Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' })))).toEqual({
      state: 'unreachable',
      line: `[db] Can't reach the app database at localhost:5432 (ECONNREFUSED). Is Postgres running?${SETUP}`,
    });
  });

  it('names what to check for each network failure, without the local setup pointer for a remote host', async () => {
    const cases: Array<[unknown, string]> = [
      [withCode('getaddrinfo ENOTFOUND db.example.com', 'ENOTFOUND'), "(ENOTFOUND). That host name doesn't resolve: check DATABASE_HOST (or DATABASE_URL)."],
      [withCode('connect ECONNREFUSED 10.0.0.1:5432', 'ECONNREFUSED'), '(ECONNREFUSED). Nothing is listening at that host and port.'],
      [withCode('write EPIPE', 'EPIPE'), '(EPIPE). write EPIPE'],
      [new Error('The server does not support SSL connections'), '. It has no TLS: set DATABASE_SSL=false (a local Postgres has none).'],
      [new Error('timeout exceeded when trying to connect'), '. No answer within the connect timeout: check the host, the port and any firewall in between.'],
      [Object.assign(new AggregateError([new Error('connect EHOSTUNREACH 10.0.0.1:5432')], ''), { code: 'EHOSTUNREACH' }), '(EHOSTUNREACH). connect EHOSTUNREACH 10.0.0.1:5432'],
      [Object.assign(new AggregateError([], ''), { code: 'ENETUNREACH' }), '(ENETUNREACH). Check the host, the port and the network in between.'],
    ];
    for (const [error, rest] of cases) {
      expect(await check(REMOTE, failing(error))).toEqual({ state: 'unreachable', line: `[db] Can't reach the app database at db.example.com:5432 ${rest}`.replace(' .', '.') });
    }
  });

  it('says the server rejected the connection, and what to change, for an error it sent back', async () => {
    const cases: Array<[Record<string, string>, unknown, string]> = [
      [REMOTE, withCode('password authentication failed for user "app"', '28P01'), '(28P01). Sign-in refused: check DATABASE_USER and DATABASE_PASSWORD.'],
      [REMOTE, withCode('no pg_hba.conf entry for host "1.2.3.4", user "app", database "querynew", no encryption', '28000'), '(28000). It requires TLS: set DATABASE_SSL=true.'],
      [REMOTE, withCode('pg_hba.conf rejects connection for host "1.2.3.4"', '28000'), '(28000). Sign-in refused: check DATABASE_USER and DATABASE_PASSWORD.'],
      [REMOTE, withCode('database "querynew" does not exist', '3D000'), "(3D000). That database doesn't exist: create it, or check DATABASE_NAME."],
    ];
    for (const [env, error, rest] of cases) {
      const { state, line } = await check(env, failing(error));
      expect(state).toBe('rejected');
      expect(line).toBe(`[db] The app database at db.example.com:5432 rejected the connection ${rest}`);
      expect(line).not.toContain('s3cret');
    }
  });

  it('suspects another local Postgres on the port when the user or the database is missing there', async () => {
    for (const error of [withCode('role "querynew" does not exist', '28000'), withCode('database "querynew" does not exist', '3D000')]) {
      const { state, line } = await check(LOCAL, failing(error));
      expect(state).toBe('rejected');
      expect(line).toMatch(/^\[db\] The app database at localhost:5432 rejected the connection \((28000|3D000)\)\. That (user|database) doesn't exist/);
      expect(line).toContain('Another Postgres may be answering on that port (Homebrew, Postgres.app)');
      expect(line).toMatch(/Setup: README, "Local development"\.$/);
    }
  });

  it('names DATABASE_URL when it is not a URL, and brackets an IPv6 host', async () => {
    const refused = withCode('connect ECONNREFUSED', 'ECONNREFUSED');
    expect((await check({ DATABASE_URL: 'not a url' }, failing(refused))).line).toBe("[db] Can't reach the app database at DATABASE_URL (ECONNREFUSED). Nothing is listening at that host and port.");
    expect((await check({ DATABASE_URL: 'postgres://u:p@[::1]:5433/d' }, failing(refused))).line).toBe(
      `[db] Can't reach the app database at [::1]:5433 (ECONNREFUSED). Is Postgres running?${SETUP}`,
    );
  });
});
