import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dashboards } from '@/lib/db/schema';
import { parameterizeQuery } from '@/lib/warehouse/parameterize';
import { resolveDashboardSql } from './drilldown';

// The SQL the app writes for a dashboard on a Postgres connection, run on a
// real Postgres (PGlite: Postgres compiled to WASM, in this process): the binds
// a refresh sends and the literals a drill-down inlines.

type DashboardRow = typeof dashboards.$inferSelect;

const NOW = new Date('2026-03-15T12:00:00Z');
const dashboard = (filterValues: Record<string, unknown>) => ({ filterValues, filterDefinitions: [] }) as unknown as DashboardRow;

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.waitReady;
  await db.exec(`
    CREATE TABLE t (d date, r text, n int);
    INSERT INTO t VALUES ('2025-12-31', 'EU', 1), ('2026-01-01', 'EU', 2), ('2026-01-15', 'US', 3), ('2026-01-31', 'APAC', 4), ('2026-02-01', 'EU', 5);
  `);
}, 60_000);

afterAll(async () => {
  await db?.close();
});

const QUERY = 'SELECT n FROM t WHERE r IN (:region) AND d BETWEEN :range_start AND :range_end ORDER BY n';
const PARAMS = { region: 'region', range_start: 'range_start', range_end: 'range_end' };
const RANGE = { range_start: '2026-01-01', range_end: '2026-01-31' };

describe('dashboard SQL on Postgres', () => {
  it('runs with $n binds, arrays expanded and the range bound as dates', async () => {
    const { sql, binds } = parameterizeQuery(QUERY, PARAMS, { region: ['EU', 'US'], ...RANGE }, 'postgres');
    const { rows } = await db.query<{ n: number }>(sql, binds as unknown[]);
    expect(rows.map((r) => r.n)).toEqual([2, 3]);
  });

  it('runs a :name repeated in SELECT and GROUP BY, which needs one $n', async () => {
    const query = "SELECT date_trunc(:grain, d) AS g, count(*)::int AS c FROM t WHERE r IN (:region) GROUP BY date_trunc(:grain, d) ORDER BY g";
    const { sql, binds } = parameterizeQuery(query, { grain: 'grain', region: 'region' }, { grain: 'month', region: ['EU'] }, 'postgres');
    const { rows } = await db.query<{ c: number }>(sql, binds as unknown[]);
    expect(rows.map((r) => r.c)).toEqual([1, 1, 1]);
  });

  it('matches no rows for an empty array', async () => {
    const { sql, binds } = parameterizeQuery(QUERY, PARAMS, { region: [], ...RANGE }, 'postgres');
    expect((await db.query(sql, binds as unknown[])).rows).toEqual([]);
  });

  it('runs the drill-down SQL, filters inlined, to the same rows', async () => {
    const sql = resolveDashboardSql(QUERY, { region: 'region' }, dashboard({ region: ['EU', 'US'], range_preset: 'custom', ...RANGE }), undefined, NOW, 'postgres');
    expect((await db.query<{ n: number }>(sql)).rows.map((r) => r.n)).toEqual([2, 3]);
  });

  // NUL is left out: Postgres refuses it in text whichever way it is written.
  const VALUES = ["'", '\\', "\\'", "x\\", "'; DELETE FROM t; --", "\\'; DELETE FROM t; --", '*/ --', '$$ $a$', 'é 🎉 \u2028', 'C:\\new\\table', "E'\\x27'"];

  it.each(['on', 'off'])('inlines every value as itself with standard_conforming_strings %s', async (setting) => {
    await db.exec(`SET standard_conforming_strings = ${setting}`);
    try {
      for (const value of VALUES) {
        const sql = resolveDashboardSql('SELECT :v AS v', { v: 'v' }, dashboard({ v: value }), undefined, NOW, 'postgres');
        const { rows } = await db.query<{ v: string }>(sql);
        expect(rows, `${JSON.stringify(value)} as ${sql}`).toEqual([{ v: value }]);
      }
      expect((await db.query<{ count: number }>('SELECT count(*)::int AS count FROM t')).rows).toEqual([{ count: 5 }]);
    } finally {
      await db.exec('RESET standard_conforming_strings');
    }
  });

  it("would misread Snowflake's literal: doubling a backslash in a standard string keeps both", async () => {
    const snowflake = resolveDashboardSql('SELECT :v AS v', { v: 'v' }, dashboard({ v: 'C:\\' }), undefined, NOW, 'snowflake');
    expect((await db.query<{ v: string }>(snowflake)).rows).toEqual([{ v: 'C:\\\\' }]);
  });
});
