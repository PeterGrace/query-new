import { beforeEach, describe, expect, it, vi } from 'vitest';
import { combineGrades, gradeTrace, type GradeDeps } from './grade';
import { NoReferenceWarehouseError } from './kpi';
import type { EvalTrace, GradableCase, GradeResult } from './types';

const trace: EvalTrace = {
  runId: 'r', sessionId: 's', status: 'completed', finalText: 'Current total ARR is $24.40M.', artifacts: [],
  toolCalls: [{ name: 'query_snowflake', input: { sql: 'SELECT …' }, result: { columns: ['TOTAL_ARR'], rows: [{ TOTAL_ARR: 24_404_590.19 }] } }],
  tokens: { input: 0, output: 0 }, durationMs: 0,
};
const kpiCase: GradableCase = {
  id: 'kpi-case', mode: 'analytics', prompt: 'What is our current total ARR?', judgeRubric: 'Presentation.',
  expectKpis: [{ name: 'current total ARR', column: 'TOTAL_ARR', referenceSql: { sql: 'SELECT …' } }],
};

const runReferenceSql = vi.fn<NonNullable<GradeDeps['runReferenceSql']>>();
const judge = vi.fn<NonNullable<GradeDeps['judge']>>();
const warn = vi.fn();
const deps = (over: Partial<GradeDeps> = {}): GradeDeps => ({ runReferenceSql, judge, warn, ...over });

beforeEach(() => {
  runReferenceSql.mockReset().mockResolvedValue([{ TOTAL_ARR: 24_404_590.19 }]);
  judge.mockReset().mockResolvedValue({ score: 0.6, rationale: 'r', usage: { input: 3, output: 2 } });
  warn.mockReset();
});

describe('gradeTrace', () => {
  it('grades the KPI against the reference SQL next to the judge, and counts the judge tokens', async () => {
    const r = await gradeTrace(kpiCase, trace, deps());
    expect(r.grades.map((g) => [g.dimension, g.score])).toEqual([['kpi', 1], ['data_quality', 0.6]]);
    expect(r.overall).toBeCloseTo(0.8);
    expect(r.passed).toBe(true);
    expect(r.judgeTokens).toEqual({ input: 3, output: 2 });
    expect(r).toMatchObject({ weight: 1, passThreshold: 0.7 });
    expect(runReferenceSql).toHaveBeenCalledWith('SELECT …');
  });

  it('fails the case on a wrong figure whatever the other dimensions say', async () => {
    judge.mockResolvedValue({ score: 1, rationale: 'r', usage: { input: 0, output: 0 } });
    runReferenceSql.mockResolvedValue([{ TOTAL_ARR: 25_109_187.31 }]);
    const c: GradableCase = { ...kpiCase, expectTools: { mustCall: ['query_snowflake'] } };
    const r = await gradeTrace(c, trace, deps());
    expect(r.grades.map((g) => [g.dimension, g.score])).toEqual([['tool_usage', 1], ['kpi', 0], ['data_quality', 1]]);
    expect(r.passed).toBe(false);
    expect(r.overall).toBeCloseTo(2 / 3);
  });

  it('fails a KPI with an invalid column pattern on its own, so a missed KPI still fails the case', async () => {
    judge.mockResolvedValue({ score: 1, rationale: 'r', usage: { input: 0, output: 0 } });
    const c: GradableCase = {
      ...kpiCase,
      expectKpis: [
        { name: 'current total ARR', column: 'TOTAL_ARR', value: 2_440_459.02 },
        { name: 'broken', column: '/(/', referenceSql: { sql: 'SELECT …' } },
      ],
    };
    const r = await gradeTrace(c, trace, deps());
    expect(r.grades.map((g) => [g.dimension, g.score])).toEqual([['kpi', 0], ['data_quality', 1]]);
    expect(r.grades[0].checks[1]).toEqual({ name: 'kpi broken', passed: false, detail: expect.stringMatching(/^invalid column pattern \/\(\/: /) });
    expect(r.passed).toBe(false);
    expect(runReferenceSql).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('skips the KPI without a warehouse, marks it errored when its reference query fails, and never passes the case', async () => {
    judge.mockResolvedValue({ score: 1, rationale: 'r', usage: { input: 0, output: 0 } });
    const offline = await gradeTrace(kpiCase, trace, deps({ runReferenceSql: null }));
    expect(offline.grades.map((g) => g.dimension)).toEqual(['data_quality']);
    expect(offline).toMatchObject({ overall: 1, passed: false, kpisUngraded: [{ name: 'current total ARR', reason: 'no Snowflake connection' }] });
    expect(warn).toHaveBeenCalledWith('KPI current total ARR skipped — no Snowflake connection');
    runReferenceSql.mockRejectedValue(new Error('SQL compilation error'));
    expect((await gradeTrace(kpiCase, trace, deps())).grades.map((g) => g.dimension)).toEqual(['data_quality']);
    expect(warn).toHaveBeenCalledWith('KPI current total ARR errored — SQL compilation error');
  });

  it("keeps grading the other KPIs when one KPI's reference query fails, so a missed figure still fails the case", async () => {
    judge.mockResolvedValue({ score: 1, rationale: 'r', usage: { input: 0, output: 0 } });
    let named = 100;
    // The default warehouse is unavailable; only the named connection runs.
    runReferenceSql.mockImplementation(async (_sql, connection) => {
      if (connection === 'sales') return [{ TOTAL_ARR: named }];
      throw new Error('no Snowflake connection to run reference SQL on');
    });
    const c: GradableCase = {
      ...kpiCase,
      expectKpis: [
        { name: 'current total ARR', column: 'TOTAL_ARR', referenceSql: { sql: 'SELECT …' } },
        { name: 'sales ARR', column: 'TOTAL_ARR', referenceSql: { sql: 'SELECT sales', connection: 'sales' } },
      ],
    };
    const missed = await gradeTrace(c, trace, deps());
    expect(missed.grades.map((g) => [g.dimension, g.score])).toEqual([['kpi', 0], ['data_quality', 1]]);
    expect(missed.grades[0].checks.map((k) => k.name)).toEqual(['kpi sales ARR']);
    expect(missed.passed).toBe(false);
    named = 24_404_590.19;
    const matched = await gradeTrace(c, trace, deps());
    expect(matched.grades.map((g) => [g.dimension, g.score])).toEqual([['kpi', 1], ['data_quality', 1]]);
    expect(matched).toMatchObject({ overall: 1, passed: false, kpisUngraded: [{ name: 'current total ARR', reason: 'no Snowflake connection to run reference SQL on' }] });
  });

  it('hands the judge the reference SQL ground truth', async () => {
    const c: GradableCase = { id: 'c', mode: 'analytics', prompt: 'How many tables?', referenceSql: { sql: 'SELECT 3 AS C', extract: (rows) => Number(rows[0].C) } };
    runReferenceSql.mockResolvedValue([{ C: 3 }]);
    const r = await gradeTrace(c, trace, deps());
    expect(judge).toHaveBeenCalledWith(c, trace, 3);
    expect(r.grades[0].checks[0]).toEqual({ name: 'reference SQL ground truth', passed: true, detail: 'truth=3' });
  });

  it("names a failing case-level reference query's error, and reads skipped only with nowhere to run it", async () => {
    const c: GradableCase = { id: 'c', mode: 'analytics', prompt: 'How many tables?', referenceSql: { sql: 'SELECT 3 AS C', extract: (rows) => Number(rows[0].C) } };
    const check = async (over: Partial<GradeDeps> = {}) => (await gradeTrace(c, trace, deps(over))).grades[0].checks[0];
    runReferenceSql.mockRejectedValue(new Error('SQL compilation error'));
    expect(await check()).toEqual({ name: 'reference SQL ground truth', passed: false, detail: 'errored — SQL compilation error' });
    expect(judge).toHaveBeenLastCalledWith(c, trace, null);
    runReferenceSql.mockRejectedValue(new NoReferenceWarehouseError('no Snowflake connection to run reference SQL on'));
    expect(await check()).toEqual({ name: 'reference SQL ground truth', passed: false, detail: 'no Snowflake connection to run reference SQL on — skipped' });
    expect(await check({ runReferenceSql: null })).toEqual({ name: 'reference SQL ground truth', passed: false, detail: 'no Snowflake connection — skipped' });
  });

  it('without a judge, scores facts alone, and no data quality when there are none', async () => {
    const c: GradableCase = { id: 'c', mode: 'analytics', prompt: 'ARR?', expectedFacts: ['24.40M', 'churn'], judgeRubric: 'States ARR.' };
    expect((await gradeTrace(c, trace, deps({ judge: null }))).grades).toEqual([
      { dimension: 'data_quality', score: 0.5, checks: [expect.objectContaining({ passed: true }), expect.objectContaining({ passed: false })] },
    ]);
    const r = await gradeTrace({ ...c, expectedFacts: undefined }, trace, deps({ judge: null }));
    expect(r.grades).toEqual([]);
    expect(r).toMatchObject({ overall: 0, passed: false });
    expect(warn).toHaveBeenCalledWith('data quality not scored — no judge, and no expected facts');
  });

  it("grades the caller's dimensions after widgets and before the KPI", async () => {
    const extra: GradeResult = { dimension: 'workflow', score: 1, checks: [] };
    const c: GradableCase = { ...kpiCase, expectTools: { mustCall: ['query_snowflake'] }, expectWidgets: { sqlMustMatch: ['TOTAL'] } };
    const r = await gradeTrace(c, trace, deps({
      extraDimensions: async (tokens) => {
        tokens.input += 10;
        return [extra];
      },
    }));
    expect(r.grades.map((g) => g.dimension)).toEqual(['tool_usage', 'widgets', 'workflow', 'kpi', 'data_quality']);
    expect(r.judgeTokens).toEqual({ input: 13, output: 2 });
  });

  it('scores a failed run zero without grading it', async () => {
    const r = await gradeTrace({ ...kpiCase, weight: 2, passThreshold: 0.5 }, { ...trace, status: 'failed' }, deps());
    expect(r).toEqual({ weight: 2, passThreshold: 0.5, grades: [], judgeTokens: { input: 0, output: 0 }, overall: 0, passed: false, kpisUngraded: [] });
    expect(judge).not.toHaveBeenCalled();
  });
});

describe('combineGrades', () => {
  const g = (dimension: GradeResult['dimension'], score: number): GradeResult => ({ dimension, score, checks: [] });
  it('averages the dimensions against the threshold', () => {
    expect(combineGrades([g('tool_usage', 1), g('data_quality', 0.5)], 0.7)).toEqual({ overall: 0.75, passed: true });
    expect(combineGrades([], 0)).toEqual({ overall: 0, passed: true });
  });
  it('caps a KPI miss below the threshold, and fails it even at a threshold under the margin', () => {
    expect(combineGrades([g('kpi', 0.5), g('data_quality', 1)], 0.7)).toEqual({ overall: 0.69, passed: false });
    expect(combineGrades([g('kpi', 0.5), g('data_quality', 1)], 0)).toEqual({ overall: 0, passed: false });
  });
});
