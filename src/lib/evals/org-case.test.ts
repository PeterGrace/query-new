import { describe, expect, it } from 'vitest';
import { parseEvalsYaml } from './case-schema';
import { gradeTrace } from './grade';
import { toGradableCase } from './org-case';
import type { EvalTrace } from './types';

function onlyCase(yaml: string) {
  const parsed = parseEvalsYaml(yaml);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  return parsed.value.cases[0];
}

describe('toGradableCase', () => {
  it("maps every evals.yaml field to the graders' case", () => {
    const spec = onlyCase(`
cases:
  - id: arr
    question: What is ARR?
    history: [{ role: user, content: hi }]
    expect:
      facts: ["24.4"]
      kpis:
        - { name: ARR, column: arr_usd, value: 24.4, tolerance: 0.05 }
        - { name: Seats, column: "/^seats/i", referenceSql: "SELECT 3" }
      tools: { mustCall: [query_snowflake], mustNotCall: [web_search], sqlMustMatch: ["/fct_arr/i"] }
    rubric: Clear?
    weight: 2
    passThreshold: 0.8
`);
    expect(toGradableCase(spec)).toEqual({
      id: 'arr',
      mode: 'analytics',
      prompt: 'What is ARR?',
      expectTools: { mustCall: ['query_snowflake'], mustNotCall: ['web_search'], sqlMustMatch: ['/fct_arr/i'] },
      expectedFacts: ['24.4'],
      expectKpis: [
        { name: 'ARR', column: 'arr_usd', tolerance: { rel: 0.05 }, value: 24.4 },
        { name: 'Seats', column: '/^seats/i', tolerance: { rel: 0.01 }, referenceSql: { sql: 'SELECT 3' } },
      ],
      judgeRubric: 'Clear?',
      weight: 2,
      passThreshold: 0.8,
    });
  });

  it("carries a KPI's connection onto its reference SQL", () => {
    const spec = onlyCase('cases:\n  - id: a\n    question: q\n    expect:\n      kpis:\n        - { name: ARR, column: ARR, referenceSql: "SELECT 1", connection: sales }\n');
    expect(toGradableCase(spec).expectKpis).toEqual([{ name: 'ARR', column: 'ARR', tolerance: { rel: 0.01 }, referenceSql: { sql: 'SELECT 1', connection: 'sales' } }]);
  });

  it('grades the string forms as evals.yaml documents them', async () => {
    const spec = onlyCase(`
cases:
  - id: k
    question: q
    expect:
      kpis: [{ name: ARR, column: ARR_USD, referenceSql: "SELECT region, arr_usd FROM t" }]
      tools: { sqlMustMatch: ["/from fct_arr/i"] }
`);
    const trace: EvalTrace = {
      runId: 'r',
      sessionId: 's',
      status: 'completed',
      finalText: '',
      artifacts: [],
      tokens: { input: 0, output: 0 },
      durationMs: 0,
      toolCalls: [{ name: 'query_snowflake', input: { sql: 'SELECT sum(x) AS arr_usd FROM FCT_ARR' }, result: { columns: ['ARR_USD'], rows: [{ ARR_USD: 10 }] } }],
    };
    const grade = await gradeTrace(toGradableCase(spec), trace, { runReferenceSql: async () => [{ REGION: 'EU', ARR_USD: 10 }], judge: null });
    expect(grade.grades.map((g) => [g.dimension, g.score])).toEqual([['tool_usage', 1], ['kpi', 1]]);
    expect(grade.passed).toBe(true);
  });
});
