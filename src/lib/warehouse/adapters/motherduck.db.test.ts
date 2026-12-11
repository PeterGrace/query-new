import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WarehouseClient } from '../types';
import { createMotherDuckAdapter, motherDuckAdapter, motherDuckClientConfig, MotherDuckSettingsSchema, type MotherDuckSettings } from './motherduck';
import { pgDriverCode, QueryTimeoutError } from './postgres';

/**
 * The MotherDuck adapter against a real account, through the Postgres
 * endpoint. It answers what the offline tests can only assume:
 * - does the endpoint support the extended protocol (and refuse a second statement there)?
 * - do duckdb_tables(), duckdb_views(), duckdb_columns(), duckdb_schemas() and duckdb_databases() work over it?
 * - do DuckDB errors carry SQLSTATEs, and which?
 * - is duckdb_databases().readonly true with a read scaling token?
 * - how does the client-side timeout behave, and is the account usable right after?
 * Findings are printed with console.info (codes and flags only, never the token).
 *
 * Runs only with MOTHERDUCK_ADAPTER_TESTS=1 and MOTHERDUCK_TOKEN. Optional:
 * MOTHERDUCK_HOST (default pg.us-east-1-aws.motherduck.com), MOTHERDUCK_DATABASE
 * (default my_db, the database every account starts with; it needs at least
 * one table in MOTHERDUCK_SCHEMA for the introspection tests), MOTHERDUCK_SCHEMA
 * (default main), MOTHERDUCK_TOKEN_KIND (read-scaling, the default, or
 * read-write). It never writes, whatever the token.
 *
 *   MOTHERDUCK_ADAPTER_TESTS=1 MOTHERDUCK_TOKEN=... MOTHERDUCK_DATABASE=my_db \
 *     npx vitest run src/lib/warehouse/adapters/motherduck.db.test.ts
 */

describe.runIf(process.env.MOTHERDUCK_ADAPTER_TESTS === '1')('MotherDuck adapter against a real account', () => {
  const token = process.env.MOTHERDUCK_TOKEN ?? '';
  const tokenKind = process.env.MOTHERDUCK_TOKEN_KIND === 'read-write' ? 'read-write' : 'read-scaling';
  const schema = process.env.MOTHERDUCK_SCHEMA ?? 'main';
  const settings: MotherDuckSettings = MotherDuckSettingsSchema.parse({
    ...(process.env.MOTHERDUCK_HOST && { host: process.env.MOTHERDUCK_HOST }),
    database: process.env.MOTHERDUCK_DATABASE ?? 'my_db',
    schemas: [schema],
    auth: { mode: 'token', tokenKind, secretRef: 'env:MOTHERDUCK_TOKEN' },
  });
  const secrets = { token };
  const RUN = { maxRows: 100, timeoutMs: 30_000 };
  let client: WarehouseClient;
  /** A raw pg client with the adapter's config, for what the adapter (rightly) won't send. */
  let raw: pg.Client;

  beforeAll(async () => {
    expect(token, 'MOTHERDUCK_TOKEN is required').not.toBe('');
    client = await motherDuckAdapter.connect(settings, secrets);
    raw = new pg.Client(motherDuckClientConfig(settings, token, 15_000));
    raw.on('error', () => {});
    await raw.connect();
  }, 60_000);

  afterAll(async () => {
    await client?.close();
    await raw?.end().catch(() => {});
  });

  const report = (finding: string, value: unknown) => console.info(`[motherduck] ${finding}: ${JSON.stringify(value)}`);
  const errorShape = (e: unknown) => ({ code: pgDriverCode(e) ?? null, prefix: /^[A-Za-z ]+ Error/.exec(String((e as Error)?.message))?.[0] ?? null });

  it('test() signs in, queries, finds the schema, and reads the read-only flag', async () => {
    const result = await motherDuckAdapter.test(settings, secrets, { timeoutMs: 60_000 });
    report('test()', result.checks.map((c) => [c.id, c.status, c.message]));
    expect(JSON.stringify(result)).not.toContain(token);
    for (const id of ['secret', 'connect', 'query', 'schemas']) expect(result.checks.find((c) => c.id === id)?.status, id).toBe('pass');
  }, 90_000);

  it('runs a query over the extended protocol (the default)', async () => {
    const result = await client.runQuery("SELECT 42 AS answer, 'x' AS s, 9007199254740993::BIGINT AS big, DATE '2024-01-15' AS d", RUN);
    expect(result.rows).toEqual([{ answer: 42, s: 'x', big: '9007199254740993', d: '2024-01-15' }]);
    const params = await client.runQuery('SELECT $1::INTEGER + 1 AS n', { ...RUN, params: [41] });
    expect(params.rows).toEqual([{ n: 42 }]);
  });

  it('refuses a second statement over the extended protocol', async () => {
    const error = await raw.query({ text: 'SELECT 1; SELECT 2', queryMode: 'extended' } as pg.QueryConfig).catch((e: unknown) => e);
    report('two statements, extended protocol', error instanceof Error ? errorShape(error) : 'accepted');
    expect(error).toBeInstanceOf(Error);
  });

  it('runs over the simple protocol too', async () => {
    const simple = await createMotherDuckAdapter({ protocol: 'simple' }).connect(settings, secrets);
    try {
      expect((await simple.runQuery('SELECT 1 AS one', RUN)).rows).toEqual([{ one: 1 }]);
      expect((await simple.listTables()).length).toBeGreaterThanOrEqual(0);
    } finally {
      await simple.close();
    }
  });

  it('caps rows and reports truncated', async () => {
    const result = await client.runQuery('SELECT range AS n FROM range(50) ORDER BY n', { ...RUN, maxRows: 10 });
    expect(result.rows).toHaveLength(10);
    expect(result.truncated).toBe(true);
  });

  it('answers the duckdb_*() catalog functions over the endpoint', async () => {
    const found: Record<string, unknown> = {};
    for (const fn of ['duckdb_tables', 'duckdb_views', 'duckdb_columns', 'duckdb_schemas', 'duckdb_databases']) {
      found[fn] = await raw
        .query(`SELECT count(*) AS n FROM ${fn}() WHERE database_name = current_database()`)
        .then((r) => `ok (${String(r.rows[0]?.n)} rows)`, (e: unknown) => errorShape(e));
    }
    found.information_schema = await raw.query('SELECT count(*) AS n FROM information_schema.tables').then(() => 'ok', (e: unknown) => errorShape(e));
    report('catalog functions', found);
  });

  it('lists and describes tables in the schema', async () => {
    const tables = await client.listTables();
    report('listTables', tables.slice(0, 5));
    expect(tables.length, `put at least one table in ${settings.database}.${schema}`).toBeGreaterThan(0);
    const described = await client.describeTable(tables[0]);
    report('describeTable', described);
    expect(described.columns.length).toBeGreaterThan(0);
    await expect(client.describeTable({ schema, name: 'qn_no_such_table_9f1c' })).rejects.toThrow(/not found/);
  });

  it('classifies DuckDB errors, with or without SQLSTATEs', async () => {
    const cases = {
      syntax: 'SELEC 1',
      unknownTable: 'SELECT * FROM qn_no_such_table_9f1c',
      unknownColumn: 'SELECT qn_no_such_column FROM range(1)',
      badCast: "SELECT 'abc'::INTEGER",
      divisionByZero: 'SELECT 1 // 0',
    };
    const shapes: Record<string, unknown> = {};
    for (const [name, sql] of Object.entries(cases)) {
      const error = await client.runQuery(sql, RUN).catch((e: unknown) => e);
      shapes[name] = error instanceof Error ? { ...errorShape(error.cause), input: motherDuckAdapter.isInputError(error), code: motherDuckAdapter.errorCode(error) } : 'no error';
    }
    report('errors', shapes);
    for (const name of ['syntax', 'unknownTable', 'unknownColumn', 'badCast']) {
      expect((shapes[name] as { input?: boolean }).input, name).toBe(true);
    }
  });

  it('reads duckdb_databases().readonly (true with a read scaling token)', async () => {
    const readonly = await raw.query('SELECT readonly FROM duckdb_databases() WHERE database_name = current_database()').then(
      (r) => r.rows[0]?.readonly,
      (e: unknown) => errorShape(e),
    );
    report(`readonly (${tokenKind} token)`, readonly);
    if (tokenKind === 'read-scaling') expect(readonly).toBe(true);
  });

  it('stops a slow query client-side, and a new connection works right after', async () => {
    const slow = await motherDuckAdapter.connect(settings, secrets);
    const started = Date.now();
    const error = await slow
      .runQuery('SELECT sum(a.range * b.range) AS s FROM range(200000) a, range(200000) b', { maxRows: 1, timeoutMs: 2_000 })
      .catch((e: unknown) => e);
    report('timeout', { error: (error as Error)?.name, ms: Date.now() - started });
    expect(error).toBeInstanceOf(QueryTimeoutError);
    expect(Date.now() - started).toBeLessThan(10_000);
    await slow.close();
    const next = await motherDuckAdapter.connect(settings, secrets);
    try {
      expect((await next.runQuery('SELECT 1 AS one', RUN)).rows).toEqual([{ one: 1 }]);
    } finally {
      await next.close();
    }
  }, 60_000);
});
