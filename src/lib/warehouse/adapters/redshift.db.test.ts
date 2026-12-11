import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANY_HOST } from '@/lib/net/__fixtures__/host-guard';
import { QueryTimeoutError } from './postgres';
import { createRedshiftAdapter, RedshiftSettingsSchema, type RedshiftSettings } from './redshift';

// The default server is local: loopback, which the host policy refuses.
const redshiftAdapter = createRedshiftAdapter({ hostGuard: ANY_HOST });

/**
 * The Redshift adapter against a real cluster or Serverless workgroup: what
 * the offline suite can only assume from the AWS docs. Never run yet (no
 * cluster when it was written). Runs only with REDSHIFT_ADAPTER_TESTS=1 and
 * REDSHIFT_ADAPTER_URL, a redshift:// (or postgres://) URL for a user that can
 * create schemas and users, on a throwaway database: it creates its own schema
 * and user and drops both. TLS is verify-full against the system CAs.
 *
 *   REDSHIFT_ADAPTER_TESTS=1 REDSHIFT_ADAPTER_URL=redshift://admin:...@acme.abc.us-east-1.redshift.amazonaws.com:5439/dev \
 *     npx vitest run src/lib/warehouse/adapters/redshift.db.test.ts
 *
 * Open questions it answers (printed with console.info where the answer is a
 * finding rather than a pass/fail):
 * - Does BEGIN READ ONLY work for ordinary SELECTs (the unverified reports
 *   say some fail)? Does it block writes?
 * - statement_timeout → 57014; pg_cancel_backend from a second session.
 * - The extended protocol refusing two statements.
 * - svv_all_tables / svv_all_columns / svv_table_info as the adapter reads them.
 * - has_table_privilege with a schema-qualified name, one privilege per call;
 *   whether a comma-separated list is accepted.
 * - A wrong password's SQLSTATE (28000 vs 28P01).
 * - has_schema_privilege with ALTER and DROP; svv_column_privileges for a
 *   column-level grant.
 */

describe.runIf(process.env.REDSHIFT_ADAPTER_TESTS === '1')('Redshift adapter against a real cluster', () => {
  const url = new URL(process.env.REDSHIFT_ADAPTER_URL ?? 'redshift://localhost/dev');
  const run = randomBytes(4).toString('hex');
  const schema = `qn_adapter_${run}`;
  const reader = `qn_reader_${run}`;
  // Redshift: 8-64 characters, upper and lower case and a digit.
  const readerPassword = `Qn${randomBytes(12).toString('hex')}A1`;
  const database = decodeURIComponent(url.pathname.slice(1)) || 'dev';
  const port = Number(url.port || 5439);
  let admin: pg.Client;

  const settings = (overrides: Record<string, unknown> = {}): RedshiftSettings =>
    RedshiftSettingsSchema.parse({
      host: url.hostname,
      port,
      database,
      user: reader,
      schemas: [schema],
      auth: { mode: 'password', secretRef: 'secret:RS_PASSWORD' },
      ...overrides,
    });
  const secrets = { password: readerPassword };
  const connectAs = async (user: string, password: string) => {
    const client = new pg.Client({ host: url.hostname, port, database, user, password, ssl: { rejectUnauthorized: true, servername: url.hostname } });
    await client.connect();
    return client;
  };
  // Redshift has no sleep on compute nodes: a cross join with md5 per row runs for seconds. The marker defeats the result cache.
  const slowSql = (marker: string) =>
    `SELECT count(*) AS ${marker} FROM ${schema}.t a, ${schema}.t b, ${schema}.t c, ${schema}.t d, ${schema}.t e, ${schema}.t f, ${schema}.t g, ${schema}.t h
     WHERE md5(a.id || '-' || b.id || c.id || d.id || e.id || f.id || g.id || h.id) LIKE 'zzz%'`;

  beforeAll(async () => {
    admin = await connectAs(decodeURIComponent(url.username), decodeURIComponent(url.password));
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.query(`CREATE TABLE ${schema}.t (id int NOT NULL, label varchar(32) DEFAULT 'x', amount numeric(12,2))`);
    await admin.query(`INSERT INTO ${schema}.t (id, amount) VALUES (1, 1.5), (2, 2.5), (3, 3.5), (4, 4.5), (5, 5.5), (6, 6.5), (7, 7.5), (8, 8.5), (9, 9.5), (10, 10.5)`);
    await admin.query(`ANALYZE ${schema}.t`);
    await admin.query(`COMMENT ON TABLE ${schema}.t IS 'Ten rows'`);
    await admin.query(`COMMENT ON COLUMN ${schema}.t.amount IS 'Amount in USD'`);
    await admin.query(`CREATE VIEW ${schema}.v AS SELECT id FROM ${schema}.t`);
    await admin.query(`CREATE TABLE ${schema}.hidden (x int)`);
    await admin.query(`COMMENT ON TABLE ${schema}.hidden IS 'not granted'`);
    await admin.query(`CREATE USER ${reader} PASSWORD '${readerPassword}'`);
    await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO ${reader}`);
    await admin.query(`GRANT SELECT ON ${schema}.t, ${schema}.v TO ${reader}`);
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
    await admin.query(`DROP USER IF EXISTS ${reader}`).catch(() => {});
    await admin.end();
  });

  it('BEGIN READ ONLY: which SELECTs work inside it, and whether it blocks writes', async () => {
    const probes: [string, string][] = [
      ['plain', `SELECT id FROM ${schema}.t ORDER BY id`],
      ['DISTINCT', `SELECT DISTINCT label FROM ${schema}.t`],
      ['CTE', `WITH x AS (SELECT id, amount FROM ${schema}.t) SELECT sum(amount) FROM x`],
      ['window', `SELECT id, sum(amount) OVER (ORDER BY id ROWS UNBOUNDED PRECEDING) FROM ${schema}.t`],
      ['TOP', `SELECT TOP 3 id FROM ${schema}.t ORDER BY id`],
      ['LISTAGG', `SELECT LISTAGG(id, ',') WITHIN GROUP (ORDER BY id) FROM ${schema}.t`],
      ['APPROXIMATE', `SELECT APPROXIMATE COUNT(DISTINCT id) FROM ${schema}.t`],
      ['system view', `SELECT count(*) FROM svv_all_tables WHERE schema_name = '${schema}'`],
      ['leader-node catalog', `SELECT count(*) FROM pg_catalog.pg_namespace`],
    ];
    const client = await connectAs(reader, readerPassword);
    const outcomes: Record<string, string> = {};
    try {
      for (const [label, sql] of probes) {
        await client.query('BEGIN READ ONLY');
        outcomes[label] = await client.query(sql).then(
          () => 'ok',
          (e: { code?: string }) => `SQLSTATE ${e.code}`,
        );
        await client.query('ROLLBACK');
      }
      await client.query('BEGIN READ ONLY');
      outcomes['write (CREATE TEMP TABLE)'] = await client.query('CREATE TEMP TABLE qn_probe (x int)').then(
        () => 'ok: NOT blocked',
        (e: { code?: string }) => `SQLSTATE ${e.code}`,
      );
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
    console.info('[redshift.db.test] BEGIN READ ONLY outcomes:', outcomes);
    for (const [label] of probes) expect.soft(outcomes[label], label).toBe('ok');
    expect.soft(outcomes['write (CREATE TEMP TABLE)']).toBe('SQLSTATE 25006');
  });

  it("reports the server's statement_timeout (57014) as a timeout and keeps the connection", async () => {
    const client = await redshiftAdapter.connect(settings(), secrets);
    try {
      const started = Date.now();
      const error = await client.runQuery(slowSql(`qn_timeout_${run}`), { maxRows: 10, timeoutMs: 1000 }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(QueryTimeoutError);
      // The server's timer, not the client's guard (timeout + 2 s grace): the cause carries the SQLSTATE.
      expect(((error as Error).cause as { code?: string } | undefined)?.code).toBe('57014');
      expect(Date.now() - started).toBeLessThan(3000);
      const after = await client.runQuery(`SELECT count(*) AS n FROM ${schema}.t`, { maxRows: 10, timeoutMs: 10_000 });
      expect(after.rows).toEqual([{ n: 10 }]);
    } finally {
      await client.close();
    }
  });

  it('cancels the running query with pg_cancel_backend when the signal aborts', async () => {
    const marker = `qn_cancel_${run}`;
    const client = await redshiftAdapter.connect(settings(), secrets);
    try {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 1000);
      const error = await client.runQuery(slowSql(marker), { maxRows: 10, timeoutMs: 120_000, signal: controller.signal }).catch((e: unknown) => e);
      expect(error).toMatchObject({ name: 'QueryTimeoutError', reason: 'aborted' });
      let running = 1;
      for (let i = 0; i < 30 && running > 0; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const { rows } = await admin.query(`SELECT count(*) AS n FROM sys_query_history WHERE status = 'running' AND query_text LIKE $1`, [`%${marker}%`]);
        running = Number(rows[0].n);
      }
      expect(running).toBe(0);
      await expect(client.runQuery('SELECT 1', { maxRows: 1, timeoutMs: 1000 })).rejects.toThrow(/connection is closed/);
    } finally {
      await client.close();
    }
  }, 30_000);

  it('runs on the extended protocol, which refuses a second statement', async () => {
    const client = await connectAs(reader, readerPassword);
    try {
      await expect(client.query({ text: 'SELECT 1; SELECT 2', queryMode: 'extended' } as pg.QueryConfig)).rejects.toMatchObject({ code: '42601' });
    } finally {
      await client.end();
    }
    const adapterClient = await redshiftAdapter.connect(settings(), secrets);
    try {
      const result = await adapterClient.runQuery(`SELECT id FROM ${schema}.t ORDER BY id`, { maxRows: 4, timeoutMs: 10_000 });
      expect(result).toMatchObject({ columns: ['id'], rows: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }], truncated: true });
      const top = await adapterClient.runQuery(`SELECT TOP 20 id FROM ${schema}.t ORDER BY id`, { maxRows: 4, timeoutMs: 10_000 });
      expect(top.truncated).toBe(true);
      const bound = await adapterClient.runQuery(`SELECT id FROM ${schema}.t WHERE id = $1`, { maxRows: 4, timeoutMs: 10_000, params: [3] });
      expect(bound.rows).toEqual([{ id: 3 }]);
    } finally {
      await adapterClient.close();
    }
  });

  it('returns exact, JSON-safe values', async () => {
    const client = await redshiftAdapter.connect(settings(), secrets);
    try {
      const { rows } = await client.runQuery(
        `SELECT 9007199254740993::bigint AS big, 123.45::numeric(12,2) AS num, '2024-01-15'::date AS d,
                '2024-01-15 23:30:00.123456'::timestamp AS ts, '2024-01-15 23:30:00+00'::timestamptz AS tstz,
                JSON_PARSE('{"k":[1,2]}') AS sup, ST_Point(1, 2) AS geom`,
        { maxRows: 1, timeoutMs: 10_000 },
      );
      console.info('[redshift.db.test] types:', rows[0]);
      expect(rows[0]).toMatchObject({ big: '9007199254740993', num: 123.45, d: '2024-01-15', ts: '2024-01-15T23:30:00.123456', tstz: '2024-01-15T23:30:00Z' });
      expect(typeof rows[0].sup).toBe('string');
      expect(typeof rows[0].geom).toBe('string');
      expect(JSON.parse(JSON.stringify(rows))).toEqual(rows);
    } finally {
      await client.close();
    }
  });

  it('returns ISO dates for a user whose datestyle defaults to another style', async () => {
    await admin.query(`ALTER USER ${reader} SET datestyle TO 'SQL,DMY'`);
    const client = await redshiftAdapter.connect(settings(), secrets);
    try {
      const { rows } = await client.runQuery("SELECT '2024-01-15'::date AS d, '2024-01-15 23:30:00+00'::timestamptz AS tstz", { maxRows: 1, timeoutMs: 10_000 });
      expect(rows).toEqual([{ d: '2024-01-15', tstz: '2024-01-15T23:30:00Z' }]);
    } finally {
      await client.close();
      await admin.query(`ALTER USER ${reader} RESET datestyle`);
    }
  });

  it('lists and describes from the svv_* views, hiding what the user cannot read', async () => {
    const client = await redshiftAdapter.connect(settings(), secrets);
    try {
      const tables = await client.listTables();
      expect(tables).toEqual([
        // null when svv_table_info hides the row from this non-superuser (by design), else the count.
        { schema, name: 't', kind: 'TABLE', rowEstimate: expect.toBeOneOf([null, expect.any(Number)]), description: 'Ten rows' },
        { schema, name: 'v', kind: 'VIEW', rowEstimate: null, description: null },
      ]);
      // svv_table_info may hide rows from a non-superuser: then the estimate is null, not an error.
      console.info('[redshift.db.test] row estimate for t:', tables[0].rowEstimate);
      const t = await client.describeTable({ schema, name: 't' });
      expect(t).toMatchObject({ kind: 'TABLE', description: 'Ten rows' });
      expect(t.columns).toEqual([
        { name: 'id', type: 'integer', nullable: false, defaultValue: null, comment: null },
        { name: 'label', type: 'character varying(32)', nullable: true, defaultValue: expect.stringContaining("'x'"), comment: null },
        { name: 'amount', type: 'numeric(12,2)', nullable: true, defaultValue: null, comment: 'Amount in USD' },
      ]);
      await expect(client.describeTable({ schema, name: 'hidden' })).rejects.toThrow(/not found/);
    } finally {
      await client.close();
    }
  });

  it('has_table_privilege: a qualified name and one privilege per call; whether a list is accepted', async () => {
    const one = await admin.query(`SELECT has_table_privilege($1, $2, 'SELECT') AS sel, has_table_privilege($1, $2, 'INSERT') AS ins`, [reader, `${schema}.t`]);
    expect(one.rows[0]).toEqual({ sel: true, ins: false });
    const list = await admin.query(`SELECT has_table_privilege($1, $2, 'INSERT, UPDATE') AS any`, [reader, `${schema}.t`]).then(
      () => 'accepted',
      (e: { code?: string }) => `SQLSTATE ${e.code}`,
    );
    console.info('[redshift.db.test] has_table_privilege with a privilege list:', list);
  });

  it("passes the read-only check, with a note for PUBLIC's TEMP", async () => {
    const { rows } = await admin.query("SELECT has_database_privilege($1, current_database(), 'TEMP') AS temp", [reader]);
    const result = await redshiftAdapter.test(settings(), secrets, { timeoutMs: 30_000 });
    expect(result.checks.slice(0, 4).map((c) => c.status)).toEqual(['pass', 'pass', 'pass', 'pass']);
    expect(result.checks[2].message).toMatch(/Redshift \d/);
    const readOnly = result.checks[4];
    expect(readOnly.status).toBe('pass');
    if (rows[0].temp) expect(readOnly.notes?.join(' ')).toMatch(/can create temporary tables.*Spectrum/);
    expect(JSON.stringify(result)).not.toContain(readerPassword);
  });

  it('fails the read-only check for schema-level DROP alone', async () => {
    await admin.query(`GRANT DROP ON SCHEMA ${schema} TO ${reader}`);
    try {
      const readOnly = (await redshiftAdapter.test(settings(), secrets, { timeoutMs: 30_000 })).checks[4];
      expect(readOnly).toMatchObject({ status: 'fail', message: expect.stringMatching(/can alter or drop tables in schema/) });
      expect(readOnly.fix).toContain(`REVOKE DROP ON SCHEMA "${schema}" FROM "${reader}";`);
    } finally {
      await admin.query(`REVOKE DROP ON SCHEMA ${schema} FROM ${reader}`);
    }
  });

  it('lists and describes a table readable through a column-level grant', async () => {
    await admin.query(`CREATE TABLE ${schema}.cols (id int, secret varchar(8))`);
    await admin.query(`GRANT SELECT (id) ON ${schema}.cols TO ${reader}`);
    const client = await redshiftAdapter.connect(settings(), secrets);
    try {
      expect((await client.listTables()).map((t) => t.name)).toContain('cols');
      expect((await client.describeTable({ schema, name: 'cols' })).columns.map((c) => c.name)).toEqual(['id']);
    } finally {
      await client.close();
      await admin.query(`DROP TABLE ${schema}.cols`);
    }
  });

  it('fails the read-only check for a user that can write', async () => {
    await admin.query(`GRANT INSERT ON ${schema}.t TO ${reader}`);
    try {
      const result = await redshiftAdapter.test(settings(), secrets, { timeoutMs: 30_000 });
      const readOnly = result.checks[4];
      expect(readOnly.status).toBe('fail');
      expect(readOnly.message).toContain(`${schema}.t`);
      expect(readOnly.fix).toContain(`REVOKE INSERT, UPDATE, DELETE, DROP ON ALL TABLES IN SCHEMA "${schema}" FROM "${reader}";`);
    } finally {
      await admin.query(`REVOKE INSERT ON ${schema}.t FROM ${reader}`);
    }
  });

  it('rejects a wrong password in plain words', async () => {
    const raw = await connectAs(reader, 'Not-the-password1').catch((e: { code?: string }) => e);
    console.info('[redshift.db.test] wrong password SQLSTATE:', (raw as { code?: string }).code);
    const result = await redshiftAdapter.test(settings(), { password: 'Not-the-password1' }, { timeoutMs: 20_000 });
    expect(result.checks[1]).toMatchObject({ status: 'fail', message: `Password authentication failed for user "${reader}".` });
    expect(JSON.stringify(result)).not.toContain('Not-the-password1');
  });
});
