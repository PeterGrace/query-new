import { describe, expect, it } from 'vitest';
import { ARR_SQL, CHAT_RUN_ANSWER, CHAT_RUN_EVENTS, CUSTOMERS_SQL, TREND_SQL } from './__fixtures__/chat-run';
import { findKpiCandidates, MAX_KPI_CANDIDATES, MAX_ROWS_SCANNED, shownNumbers } from './answer-kpis';
import { runQueries } from './chat-draft';

describe('shownNumbers', () => {
  it('reads currency, thousands, scales and percentages with the precision they were written to', () => {
    expect(shownNumbers('$1.2M, 1,234 orders, 3.4 million users, 12.5% and 7k')).toEqual([
      { text: '$1.2M', values: [{ value: 1_200_000, halfUnit: 50_000 }] },
      { text: '1,234', values: [{ value: 1234, halfUnit: 0.5 }] },
      { text: '3.4 million', values: [{ value: 3_400_000, halfUnit: 50_000 }] },
      { text: '12.5%', values: [{ value: 12.5, halfUnit: 0.05 }, { value: 0.125, halfUnit: 0.0005 }] },
      { text: '7k', values: [{ value: 7000, halfUnit: 500 }] },
    ]);
  });

  it('skips dates, times, versions, identifiers, code and list markers', () => {
    const text = ['1. On 2026-01-31 at 10:30, v1.2.3 of Q3 shipped `LIMIT 100`.', '```sql', 'SELECT 42', '```', '<details>SELECT 7</details>'].join('\n');
    expect(shownNumbers(text)).toEqual([]);
  });
});

describe('runQueries across the SQL tool rename', () => {
  it('reads a run_sql run like the query_snowflake fixture, and a run that mixes both', () => {
    const renamed = (keep: (i: number) => boolean) =>
      CHAT_RUN_EVENTS.map((ev, i) => (ev.data.toolName === 'query_snowflake' && !keep(i) ? { ...ev, data: { ...ev.data, toolName: 'run_sql' } } : ev));
    const before = runQueries(CHAT_RUN_EVENTS);
    expect(before.queries.map((q) => q.sql)).toEqual([ARR_SQL, CUSTOMERS_SQL, TREND_SQL]);
    for (const events of [renamed(() => false), renamed((i) => i % 2 === 0)]) {
      const after = runQueries(events);
      expect(after.queries).toEqual(before.queries);
      expect(after.tools.has('run_sql')).toBe(true);
      expect(after.tools.has('query_snowflake')).toBe(false);
    }
  });
});

describe('findKpiCandidates on a fixture run', () => {
  const { queries } = runQueries(CHAT_RUN_EVENTS);
  const candidates = findKpiCandidates(CHAT_RUN_ANSWER, queries);

  it('matches each figure the answer shows to the result cell it came from, across queries, in answer order', () => {
    expect(candidates.map((c) => [c.shown, c.column, c.value, c.queryIndex, c.rowCount])).toEqual([
      ['$24.4M', 'ARR', 24412345.67, 0, 1],
      ['12.5%', 'GROWTH', 0.1251, 0, 1],
      ['1,234', 'NEW_CUSTOMERS', 1234, 1, 1],
      ['2.05M', 'REVENUE', 2050000, 2, 3],
      ['1.81M', 'REVENUE', 1810000, 2, 3],
      ['1.92M', 'REVENUE', 1920000, 2, 3],
    ]);
    expect(candidates[0]).toMatchObject({ key: '0:0:ARR', name: 'arr', sql: ARR_SQL });
    expect(candidates[2]).toMatchObject({ name: 'new customers', sql: CUSTOMERS_SQL });
  });

  it("offers each one-row figure's SQL as its referenceSql, selecting the column when it isn't the first", () => {
    expect(candidates[0].referenceSql).toBe(ARR_SQL.replace(/;$/, ''));
    expect(candidates[1].referenceSql).toBe(`SELECT "GROWTH" FROM (\n${ARR_SQL.replace(/;$/, '')}\n) AS q`);
    expect(candidates[2].referenceSql).toBe(CUSTOMERS_SQL);
  });

  it('has no referenceSql for a figure from a multi-row result, and says why', () => {
    expect(candidates[3]).toMatchObject({ sql: TREND_SQL, referenceSql: null, referenceSqlUnavailable: 'From a 3-row result: a referenceSql is read from its first row only' });
  });

  it('quotes a column name inside the wrapped query', () => {
    const [c] = findKpiCandidates('It was 5.', [{ sql: 'SELECT 1 AS "a", 5 AS "we""ird"', columns: ['a', 'we"ird'], rows: [{ a: 1, 'we"ird': 5 }] }]);
    expect(c.referenceSql).toBe('SELECT "we""ird" FROM (\nSELECT 1 AS "a", 5 AS "we""ird"\n) AS q');
  });

  it('matches a negative cell to a figure written without its sign, and ignores non-numeric cells', () => {
    const found = findKpiCandidates('Churn fell 4.2% and the region is 12.', [
      { sql: 'SELECT 1', columns: ['CHANGE', 'REGION'], rows: [{ CHANGE: -0.042, REGION: '12a' }] },
    ]);
    expect(found.map((c) => [c.column, c.value])).toEqual([['CHANGE', -0.042]]);
  });

  it('matches only the first MAX_ROWS_SCANNED rows of a result', () => {
    const rows = Array.from({ length: MAX_ROWS_SCANNED + 5 }, (_, i) => ({ N: i + 1000 }));
    const [first] = findKpiCandidates(`${1000 + MAX_ROWS_SCANNED + 1} and 1,000`, [{ sql: 'SELECT n AS N FROM t', columns: ['N'], rows }]);
    expect(first).toMatchObject({ shown: '1,000', value: 1000 });
  });

  it('keeps at most MAX_KPI_CANDIDATES', () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ N: i + 100 }));
    const answer = rows.map((r) => r.N).join(', ');
    expect(findKpiCandidates(answer, [{ sql: 'SELECT n AS N FROM t', columns: ['N'], rows }])).toHaveLength(MAX_KPI_CANDIDATES);
  });
});
