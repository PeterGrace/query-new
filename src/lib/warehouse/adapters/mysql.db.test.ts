import { randomBytes } from 'node:crypto';
import { createConnection, type Connection } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANY_HOST } from '@/lib/net/__fixtures__/host-guard';
import { SqlRefusedError } from '../read-only';
import { createMysqlAdapter, mysqlConnectionOptions, MysqlSettingsSchema, QueryTimeoutError, type MysqlSettings } from './mysql';

// The default server is local: loopback, which the host policy refuses.
const mysqlAdapter = createMysqlAdapter({ hostGuard: ANY_HOST });

/**
 * The MySQL / MariaDB adapter against a real server: the time limit, KILL
 * QUERY, the read-only transaction and the type round trip, which the offline
 * suite can only fake. Runs only with MYSQL_TESTS=1 and MYSQL_URL, a mysql://
 * URL for an administrator of a throwaway server (a CI service container or
 * `docker run mysql:8` / `mariadb:11`); set MYSQL_FLAVOR=mariadb for MariaDB.
 * It creates its own database and users and drops them.
 *
 *   MYSQL_TESTS=1 MYSQL_URL=mysql://root:root@127.0.0.1:3306/mysql \
 *     npx vitest run src/lib/warehouse/adapters/mysql.db.test.ts
 *
 * Not yet run: the machine it was written on has no MySQL, MariaDB or Docker.
 */

describe.runIf(process.env.MYSQL_TESTS === '1')('MySQL / MariaDB adapter against a real server', () => {
  const url = new URL(process.env.MYSQL_URL ?? 'mysql://root@127.0.0.1:3306/mysql');
  const flavor = process.env.MYSQL_FLAVOR === 'mariadb' ? 'mariadb' : 'mysql';
  const run = randomBytes(4).toString('hex');
  const database = `qn_adapter_${run}`;
  const reader = `qn_reader_${run}`;
  const writer = `qn_writer_${run}`;
  const password = randomBytes(18).toString('base64url');
  let admin: Connection;

  const settings = (user: string, overrides: Record<string, unknown> = {}): MysqlSettings =>
    MysqlSettingsSchema.parse({
      flavor,
      host: url.hostname,
      port: Number(url.port || 3306),
      databases: [database],
      user,
      ssl: { mode: 'disable' },
      auth: { mode: 'password', secretRef: 'secret:MYSQL_PASSWORD' },
      ...overrides,
    });
  const secrets = { password };
  const RUN = { maxRows: 100, timeoutMs: 10_000 };
  // 1000 rows: a three-way cross join is 10^9 rows, far longer than any limit here.
  const SLOW_SQL = `SELECT COUNT(*) AS n FROM ${database}.t a CROSS JOIN ${database}.t b CROSS JOIN ${database}.t c`;

  async function withClient<T>(user: string, fn: (client: Awaited<ReturnType<typeof mysqlAdapter.connect>>) => Promise<T>, adapter = mysqlAdapter): Promise<T> {
    const client = await adapter.connect(settings(user), secrets);
    try {
      return await fn(client);
    } finally {
      await client.close();
    }
  }

  beforeAll(async () => {
    admin = await createConnection({
      host: url.hostname,
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      dateStrings: true,
    });
    const statements = [
      `CREATE DATABASE ${database}`,
      `CREATE TABLE ${database}.t (id INT PRIMARY KEY) COMMENT 'Numbers'`,
      `INSERT INTO ${database}.t (id) WITH RECURSIVE g(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM g WHERE n < 1000) SELECT n FROM g`,
      `CREATE TABLE ${database}.types (
         big BIGINT, big_u BIGINT UNSIGNED, dec_col DECIMAL(30,4), d DATE, dt DATETIME(6), ts TIMESTAMP(3) NULL, tm TIME, y YEAR,
         b1 BIT(1), b64 BIT(64), j JSON, bin VARBINARY(4), txt TEXT, e ENUM('a','b'), f DOUBLE
       )`,
      // TIMESTAMP is given in UTC: the session below is set to +00:00.
      `SET time_zone = '+00:00'`,
      `INSERT INTO ${database}.types VALUES (9007199254740993, 18446744073709551615, 12345678901234567890.1234, '2024-01-15',
         '2024-01-15 23:30:00.123456', '2024-01-15 23:30:00.500', '-838:59:59', 2024, b'1', b'1111111111111111111111111111111111111111111111111111111111111111',
         '{"k":[1,2]}', 0x0102, 'héllo', 'b', 1.25)`,
      `CREATE VIEW ${database}.v AS SELECT id FROM ${database}.t WHERE id < 10`,
      `CREATE FUNCTION ${database}.bump() RETURNS INT DETERMINISTIC MODIFIES SQL DATA BEGIN INSERT INTO ${database}.t (id) VALUES (999999); RETURN 1; END`,
      `CREATE USER '${reader}'@'%' IDENTIFIED BY '${password}'`,
      `GRANT SELECT, SHOW VIEW ON ${database}.* TO '${reader}'@'%'`,
      `CREATE USER '${writer}'@'%' IDENTIFIED BY '${password}'`,
      `GRANT SELECT, INSERT, EXECUTE ON ${database}.* TO '${writer}'@'%'`,
    ];
    for (const sql of statements) await admin.query(sql);
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    for (const sql of [`DROP DATABASE IF EXISTS ${database}`, `DROP USER IF EXISTS '${reader}'@'%'`, `DROP USER IF EXISTS '${writer}'@'%'`]) {
      await admin.query(sql).catch(() => {});
    }
    await admin.end();
  });

  it("stops a slow query with the server's own time limit (3024 / 1969), and the connection goes on", async () => {
    // A long grace, so the server's limit fires before the client's guard.
    await withClient(
      reader,
      async (client) => {
        const error = await client.runQuery(SLOW_SQL, { maxRows: 10, timeoutMs: 500 }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(QueryTimeoutError);
        expect(((error as Error).cause as { errno: number }).errno).toBe(flavor === 'mariadb' ? 1969 : 3024);
        expect((await client.runQuery('SELECT 1 AS one', RUN)).rows).toEqual([{ one: 1 }]);
      },
      createMysqlAdapter({ timeoutGraceMs: 10_000, hostGuard: ANY_HOST }),
    );
  }, 30_000);

  it('kills the query from a second connection when the signal aborts', async () => {
    const client = await mysqlAdapter.connect(settings(reader), secrets);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 300);
    const error = await client.runQuery(SLOW_SQL, { maxRows: 10, timeoutMs: 60_000, signal: controller.signal }).catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'QueryTimeoutError', reason: 'aborted' });
    await client.close();
    // KILL QUERY stopped it on the server, not just in the client.
    let running = 1;
    for (let i = 0; i < 20 && running > 0; i++) {
      const [rows] = await admin.query(`SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST WHERE USER = ? AND INFO LIKE '%CROSS JOIN%'`, [reader]);
      running = Number((rows as { n: unknown }[])[0].n);
      if (running > 0) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(running).toBe(0);
  }, 30_000);

  it('blocks a write in the read-only transaction, even for a user with INSERT (1792)', async () => {
    await withClient(writer, async (client) => {
      const error = await client.runQuery(`SELECT ${database}.bump() AS x`, RUN).catch((e: unknown) => e);
      expect(((error as Error).cause as { errno: number }).errno).toBe(1792);
      expect(mysqlAdapter.errorCode(error)).toBe('SQLSTATE 25006');
      expect(mysqlAdapter.isInputError(error)).toBe(true);
    });
    const [rows] = await admin.query(`SELECT COUNT(*) AS n FROM ${database}.t WHERE id = 999999`);
    expect(Number((rows as { n: unknown }[])[0].n)).toBe(0);
  });

  it('refuses INTO OUTFILE in the guard, and the server refuses it without FILE', async () => {
    await withClient(reader, async (client) => {
      await expect(client.runQuery(`SELECT * FROM ${database}.t INTO OUTFILE '/tmp/qn_${run}'`, RUN)).rejects.toBeInstanceOf(SqlRefusedError);
    });
    const raw = await createConnection(mysqlConnectionOptions({
      host: url.hostname, port: Number(url.port || 3306), database, user: reader, password, ssl: { mode: 'disable' }, connectTimeoutMs: 5000,
    }));
    try {
      await expect(raw.query(`SELECT * FROM ${database}.t INTO OUTFILE '/tmp/qn_${run}'`)).rejects.toMatchObject({ errno: expect.any(Number) });
      // multipleStatements off: the server itself refuses a second statement.
      await expect(raw.query('SELECT 1; SELECT 2')).rejects.toMatchObject({ errno: 1064 });
    } finally {
      await raw.end();
    }
  });

  it('round-trips every tricky type as exact JSON', async () => {
    const { rows } = await withClient(reader, (client) => client.runQuery(`SELECT * FROM ${database}.types`, RUN));
    expect(rows[0]).toEqual({
      big: '9007199254740993',
      big_u: '18446744073709551615',
      dec_col: '12345678901234567890.1234',
      d: '2024-01-15',
      dt: '2024-01-15T23:30:00.123456',
      ts: '2024-01-15T23:30:00.500Z',
      tm: '-838:59:59',
      y: 2024,
      b1: 1,
      b64: '18446744073709551615',
      // MariaDB's JSON is LONGTEXT: parsed when the server marks it json (10.5+ extended metadata).
      j: flavor === 'mariadb' ? expect.anything() : { k: [1, 2] },
      bin: 'AQI=',
      txt: 'héllo',
      e: 'b',
      f: 1.25,
    });
    expect(JSON.parse(JSON.stringify(rows))).toEqual(rows);
  });

  it('keeps both values of same-named columns, with or without a LIMIT, and parses JSON once', async () => {
    await withClient(reader, async (client) => {
      const join = `SELECT a.id, b.id FROM ${database}.t a JOIN ${database}.t b ON b.id = a.id + 1 WHERE a.id = 1`;
      for (const sql of [join, `${join} LIMIT 500`]) {
        expect(await client.runQuery(sql, RUN)).toMatchObject({ columns: ['id', 'id_2'], rows: [{ id: 1, id_2: 2 }] });
      }
      if (flavor === 'mysql') {
        const json = await client.runQuery(`SELECT JSON_EXTRACT('{"zip":"02134","n":9007199254740993}', '$.zip') AS zip, CAST('9007199254740993' AS JSON) AS n`, RUN);
        expect(json.rows).toEqual([{ zip: '02134', n: '9007199254740993' }]);
      }
    });
  });

  it('caps rows, binds parameters, and lists and describes tables', async () => {
    await withClient(reader, async (client) => {
      const capped = await client.runQuery(`SELECT id FROM ${database}.t ORDER BY id LIMIT 500`, { maxRows: 100, timeoutMs: 10_000 });
      expect(capped).toMatchObject({ truncated: true });
      expect(capped.rows).toHaveLength(100);
      const bound = await client.runQuery(`SELECT id FROM ${database}.t WHERE id IN (?, ?) ORDER BY id`, { ...RUN, params: [3, 5] });
      expect(bound.rows).toEqual([{ id: 3 }, { id: 5 }]);

      const tables = await client.listTables();
      expect(tables.find((t) => t.name === 't')).toMatchObject({ kind: 'TABLE', description: 'Numbers' });
      expect(tables.find((t) => t.name === 'v')).toMatchObject({ kind: 'VIEW', rowEstimate: null, description: null });
      const t = await client.describeTable({ schema: database, name: 't' });
      expect(t.columns).toEqual([{ name: 'id', type: 'int', nullable: false, defaultValue: null, comment: null }]);
    });
  });

  it('passes the connection test for the reader and fails it for the writer', async () => {
    const ok = await mysqlAdapter.test(settings(reader), secrets);
    expect(ok.checks.map((c) => [c.id, c.status])).toEqual([
      ['secret', 'pass'],
      ['connect', 'pass'],
      ['query', 'pass'],
      ['databases', 'pass'],
      ['readOnly', 'pass'],
    ]);
    const bad = await mysqlAdapter.test(settings(writer), secrets);
    expect(bad.checks[4]).toMatchObject({ status: 'fail' });
    expect(bad.checks[4].message).toMatch(/INSERT, EXECUTE on `qn_adapter_/);
    expect(JSON.stringify([ok, bad])).not.toContain(password);
  });
});
