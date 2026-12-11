import { describe, expect, it } from 'vitest';
import { gradeToolUsage } from './tool-usage';

describe('gradeToolUsage', () => {
  const calls = ['search_knowledge', 'describe_table', 'query_snowflake', 'query_snowflake'];

  it('scores presence, absence and first-call order', () => {
    const g = gradeToolUsage(calls, {
      mustCall: ['query_snowflake', 'web_search'],
      mustNotCall: ['create_chart'],
      before: [['describe_table', 'query_snowflake'], ['query_snowflake', 'search_knowledge']],
    });
    expect(g.dimension).toBe('tool_usage');
    expect(g.checks).toEqual([
      { name: 'calls query_snowflake', passed: true, detail: undefined },
      { name: 'calls web_search', passed: false, detail: 'never called web_search' },
      { name: 'does not call create_chart', passed: true, detail: undefined },
      { name: 'describe_table before query_snowflake', passed: true, detail: undefined },
      { name: 'query_snowflake before search_knowledge', passed: false, detail: 'order violated (query_snowflake@2, search_knowledge@0)' },
    ]);
    expect(g.score).toBe(3 / 5);
  });

  it('fails an order check when either tool was never called, and passes with no checks', () => {
    expect(gradeToolUsage(calls, { before: [['web_search', 'query_snowflake']] }).score).toBe(0);
    expect(gradeToolUsage(calls, {}).score).toBe(1);
  });

  it('counts the SQL tool by either name: a case or a trace from before the rename grades the same', () => {
    const exp = { mustCall: ['query_snowflake'], before: [['describe_table', 'run_sql'] as [string, string]] };
    for (const trace of [calls, calls.map((c) => (c === 'query_snowflake' ? 'run_sql' : c))]) {
      expect(gradeToolUsage(trace, exp).score).toBe(1);
      expect(gradeToolUsage(trace, { mustCall: ['run_sql'] }).score).toBe(1);
      expect(gradeToolUsage(trace, { mustNotCall: ['query_snowflake'] }).checks[0]).toEqual({
        name: 'does not call query_snowflake', passed: false, detail: 'unexpectedly called query_snowflake',
      });
    }
  });

  it('checks each sqlMustMatch pattern against the queries, an invalid one failing its check', () => {
    const g = gradeToolUsage(calls, { sqlMustMatch: ['/from fct_arr/i', 'DIM_PLAN', /nope/, '('] }, ['SELECT 1 FROM FCT_ARR', 'select x']);
    expect(g.checks.map((c) => [c.name, c.passed])).toEqual([
      ['a query matches /from fct_arr/i', true],
      ['a query matches /DIM_PLAN/', false],
      ['a query matches /nope/', false],
      ['a query matches (', false],
    ]);
    expect(g.checks[3].detail).toMatch(/^invalid pattern/);
  });
});
