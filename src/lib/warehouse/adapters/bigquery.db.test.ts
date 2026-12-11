import type { BigQueryOptions } from '@google-cloud/bigquery';
import { describe, expect, it } from 'vitest';
import { SqlRefusedError } from '../read-only';
import type { WarehouseClient } from '../types';
import { type BigQueryClientFactory, BigQuerySettingsSchema, createBigQueryAdapter, defaultBigQueryClientFactory } from './bigquery';

/**
 * The adapter through the real @google-cloud/bigquery client against
 * goccy/bigquery-emulator v0.8.1 (project qn-test, dataset marts, table
 * fct_orders with 200 rows). Runs only with BIGQUERY_EMULATOR_TESTS=1; start
 * the emulator yourself (the release binary needs no Docker):
 *   bigquery-emulator --host=127.0.0.1 --project=qn-test --data-from-yaml=src/lib/warehouse/adapters/__fixtures__/bigquery-emulator.yaml
 * and run with
 *   env -u GOOGLE_APPLICATION_CREDENTIALS -u GOOGLE_CLOUD_PROJECT -u CLOUDSDK_CONFIG GCE_METADATA_HOST=127.0.0.1:1
 * so nothing real is ever contacted. The client signs in even for a custom
 * endpoint, so the suite swaps the key for an auth client that adds no header
 * and never fetches a token (see emulatorClient).
 *
 * Read-only: no DDL or DML is sent, not even as a dry run, because the
 * emulator executes some dry-run DDL. test() is not run here for that reason
 * (its write probe is a dry-run CREATE TABLE).
 *
 * What the emulator can't show (the unit tests fake it): the real
 * statementType (always SELECT), enforcement of maximumBytesBilled and
 * jobTimeoutMs, real error reasons (all jobInternalError), TABLE_OPTIONS
 * descriptions (no rows).
 */

const URL = process.env.BIGQUERY_EMULATOR_URL ?? 'http://127.0.0.1:9050';
// Only parsed by the adapter, never signed with: emulatorClient drops it. Shaped like a key so the adapter accepts it.
const SECRETS = {
  credentials: JSON.stringify({ type: 'service_account', client_email: 'qn-test@qn-test.iam.gserviceaccount.com', private_key: 'not-a-key' }),
};
const RUN = { maxRows: 100, timeoutMs: 30_000 };

// @google-cloud/bigquery 8.x never sets customEndpoint, so apiEndpoint alone still
// signs every request with the key (a dummy key fails in jwa before anything is
// sent; a real one would fetch a Google token). The emulator checks no auth, so
// this one adds no header and contacts nothing.
const noAuth = { getRequestHeaders: async () => new Headers() } as unknown as BigQueryOptions['authClient'];
const emulatorClient: BigQueryClientFactory = (options) =>
  defaultBigQueryClientFactory({ ...options, credentials: undefined, authClient: noAuth });

describe.runIf(process.env.BIGQUERY_EMULATOR_TESTS === '1')('BigQuery adapter against the emulator', () => {
  const adapter = createBigQueryAdapter({ apiEndpoint: URL, createClient: emulatorClient });
  const settings = BigQuerySettingsSchema.parse({
    projectId: 'qn-test',
    location: 'US',
    datasets: ['marts'],
    auth: { mode: 'service-account-json', secretRef: 'secret:BQ_KEY' },
  });

  async function withClient<T>(fn: (client: WarehouseClient) => Promise<T>): Promise<T> {
    const client = await adapter.connect(settings, SECRETS);
    try {
      return await fn(client);
    } finally {
      await client.close();
    }
  }

  it('pages through getQueryResults: exactly maxRows, truncated when more exist', async () => {
    await withClient(async (client) => {
      const capped = await client.runQuery('SELECT order_id FROM marts.fct_orders ORDER BY order_id', { ...RUN, maxRows: 50 });
      expect(capped.rows).toHaveLength(50);
      expect(capped.truncated).toBe(true);
      expect(capped.rows[49]).toEqual({ order_id: 50 });
      expect(capped.columns).toEqual(['order_id']);
      expect(capped.usage.bytesProcessed).toBeGreaterThan(0);

      const all = await client.runQuery('SELECT order_id FROM marts.fct_orders', { ...RUN, maxRows: 200 });
      expect(all.rows).toHaveLength(200);
      expect(all.truncated).toBe(false);
    });
  });

  it('takes named params (strings: the emulator refuses JS numbers)', async () => {
    await withClient(async (client) => {
      const result = await client.runQuery('SELECT COUNT(*) AS c FROM marts.fct_orders WHERE order_id <= CAST(@n AS INT64)', { ...RUN, params: { n: '5' } });
      expect(result.rows).toEqual([{ c: 5 }]);
    });
  });

  it('returns exact, JSON-safe values for every type', async () => {
    const sql = `SELECT order_id, amount, ordered_at, order_date, tags, meta,
      CAST(order_date AS DATETIME) AS dt, TIME '12:34:56' AS tm, 9007199254740993 AS big_int,
      CAST('12345678901234567890.123456789' AS BIGNUMERIC) AS bn, STRUCT(1 AS a, [9007199254740993] AS c) AS st,
      CAST(NULL AS INT64) AS nul, b'abc' AS bytes, ST_GEOGPOINT(1, 2) AS geo
      FROM marts.fct_orders WHERE order_id = 1`;
    await withClient(async (client) => {
      const { rows } = await client.runQuery(sql, RUN);
      expect(rows[0]).toMatchObject({
        order_id: 1,
        amount: 3.25,
        order_date: '2024-01-02',
        tags: ['b', 'c'],
        meta: { channel: 'web', n: 1 },
        dt: '2024-01-02T00:00:00',
        tm: '12:34:56',
        big_int: '9007199254740993',
        bn: '12345678901234567890.123456789',
        st: { a: 1, c: ['9007199254740993'] },
        nul: null,
        bytes: 'YWJj',
      });
      expect(rows[0].ordered_at).toMatch(/^2024-01-02T12:00:00(\.\d+)?Z$/);
      expect(String(rows[0].geo)).toMatch(/^POINT ?\(1 2\)$/);
      expect(JSON.parse(JSON.stringify(rows))).toEqual(rows);
    });
  });

  it('runs the BigQuery dialect: QUALIFY, UNNEST, SAFE_DIVIDE, wildcard tables, backtick paths', async () => {
    await withClient(async (client) => {
      const qualify = await client.runQuery(
        'SELECT order_id, customer_id FROM marts.fct_orders QUALIFY ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_id DESC) = 1 ORDER BY customer_id LIMIT 3',
        RUN,
      );
      expect(qualify.rows).toHaveLength(3);
      const unnest = await client.runQuery('SELECT tag, COUNT(*) AS c FROM marts.fct_orders, UNNEST(tags) AS tag GROUP BY tag ORDER BY tag', RUN);
      expect(unnest.rows.length).toBeGreaterThan(0);
      expect((await client.runQuery('SELECT SAFE_DIVIDE(1, 0) AS a', RUN)).rows).toEqual([{ a: null }]);
      expect((await client.runQuery('SELECT COUNT(*) AS c FROM `qn-test.marts.fct_*`', RUN)).rows[0].c).toBeGreaterThanOrEqual(200);
      expect((await client.runQuery('SELECT COUNT(*) AS c FROM `qn-test`.`marts`.`fct_orders`', RUN)).rows).toEqual([{ c: 200 }]);
    });
  });

  it('refuses writes before they reach the emulator', async () => {
    await withClient(async (client) => {
      await expect(client.runQuery('DELETE FROM marts.fct_orders WHERE true', RUN)).rejects.toBeInstanceOf(SqlRefusedError);
      await expect(client.runQuery('SELECT 1 # c\n; DROP TABLE marts.fct_orders', RUN)).rejects.toBeInstanceOf(SqlRefusedError);
    });
  });

  it('lists tables from INFORMATION_SCHEMA and describes one from its metadata', async () => {
    await withClient(async (client) => {
      const tables = await client.listTables();
      expect(tables).toContainEqual(expect.objectContaining({ catalog: 'qn-test', schema: 'marts', name: 'fct_orders', kind: 'TABLE' }));
      const described = await client.describeTable({ schema: 'marts', name: 'fct_orders' });
      expect(described.columns.map((c) => [c.name, c.type])).toEqual(
        expect.arrayContaining([
          ['order_id', 'INT64'],
          ['amount', 'NUMERIC'],
          ['ordered_at', 'TIMESTAMP'],
          ['tags', 'ARRAY<STRING>'],
          ['meta', 'JSON'],
        ]),
      );
      await expect(client.describeTable({ schema: 'marts', name: 'no_such_table' })).rejects.toThrow(/not found/);
    });
  });

  it('wraps emulator errors with their reason', async () => {
    await withClient(async (client) => {
      const error = await client.runQuery('SELECT nope FROM marts.fct_orders', RUN).catch((e: unknown) => e);
      expect((error as Error).message).toMatch(/^Query execution failed: /);
      expect(adapter.errorCode(error)).toBe('reason jobInternalError');
    });
  });
});
