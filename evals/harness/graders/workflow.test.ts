import { describe, it, expect } from 'vitest';
import { extractWorkflowWrite, gradeWorkflow } from './workflow';
import type { EvalTrace, ToolCall, WorkflowExpectations } from '../types';

function trace(toolCalls: ToolCall[]): EvalTrace {
  return {
    runId: 'r',
    sessionId: 's',
    status: 'completed',
    toolCalls,
    finalText: '',
    artifacts: [],
    tokens: { input: 0, output: 0 },
    durationMs: 0,
  };
}

const PROMPT = 'You are Sales Helper. Query Snowflake for sales data and render a chart for trends.';

const EXP: WorkflowExpectations = {
  nameMatches: /sales\s*helper/i,
  toolsMustInclude: ['query_snowflake', 'generate_chart'],
  systemPromptMinWords: 5,
  systemPromptMustMatch: [/sales/i, /chart/i],
};

describe('extractWorkflowWrite', () => {
  it('returns null when the run never called create_workflow', () => {
    expect(extractWorkflowWrite(trace([{ name: 'list_available_tools', input: {} }]))).toBeNull();
  });

  it('reads the create_workflow arguments', () => {
    const wf = extractWorkflowWrite(
      trace([
        { name: 'list_available_tools', input: {} },
        { name: 'create_workflow', input: { name: 'Sales Helper', system_prompt: PROMPT, allowed_tools: ['query_snowflake'] } },
      ]),
    );
    expect(wf).toEqual({ name: 'Sales Helper', description: undefined, systemPrompt: PROMPT, allowedTools: ['query_snowflake'], updates: 0 });
  });

  it('merges later update_workflow calls, keeping fields the update omits', () => {
    const wf = extractWorkflowWrite(
      trace([
        { name: 'create_workflow', input: { name: 'Sales Helper', system_prompt: PROMPT, allowed_tools: ['query_snowflake'] } },
        { name: 'update_workflow', input: { workflow_id: 'w', allowed_tools: ['query_snowflake', 'generate_chart'] } },
      ]),
    );
    expect(wf?.name).toBe('Sales Helper');
    expect(wf?.allowedTools).toEqual(['query_snowflake', 'generate_chart']);
    expect(wf?.updates).toBe(1);
  });

  it('ignores an update_workflow before any create', () => {
    expect(extractWorkflowWrite(trace([{ name: 'update_workflow', input: { name: 'X' } }]))).toBeNull();
  });
});

describe('gradeWorkflow', () => {
  it('passes every check for a correctly configured workflow', () => {
    const g = gradeWorkflow(EXP, {
      name: 'Sales Helper',
      systemPrompt: PROMPT,
      allowedTools: ['list_tables', 'query_snowflake', 'generate_chart'],
      updates: 0,
    });
    expect(g.dimension).toBe('workflow');
    expect(g.score).toBe(1);
  });

  it('matches the SQL tool by either name: a builder now enables run_sql, cases say query_snowflake', () => {
    const wf = { name: 'Sales Helper', systemPrompt: PROMPT, allowedTools: ['list_tables', 'run_sql', 'generate_chart'], updates: 0 };
    expect(gradeWorkflow(EXP, wf).score).toBe(1);
    expect(gradeWorkflow({ toolsMustInclude: ['run_sql'] }, { ...wf, allowedTools: ['query_snowflake'] }).score).toBe(1);
    expect(gradeWorkflow({ toolsMustNotInclude: ['query_snowflake'] }, wf).checks[1]).toMatchObject({ name: 'does not enable query_snowflake', passed: false });
  });

  it('fails the missing tool and reports what was enabled', () => {
    const g = gradeWorkflow(EXP, { name: 'Sales Helper', systemPrompt: PROMPT, allowedTools: ['query_snowflake'], updates: 0 });
    const failed = g.checks.filter((c) => !c.passed);
    expect(failed.map((c) => c.name)).toEqual(['enables generate_chart']);
    expect(failed[0].detail).toContain('query_snowflake');
    expect(g.score).toBeCloseTo(6 / 7);
  });

  it('scores zero when no workflow was created', () => {
    const g = gradeWorkflow(EXP, null);
    expect(g.score).toBe(0);
    expect(g.checks[0]).toMatchObject({ name: 'created a workflow', passed: false });
  });

  it('scores zero when no workflow was created, even for checks an empty workflow would pass', () => {
    const g = gradeWorkflow({ toolsMustNotInclude: ['a', 'b', 'c'], nameMatches: /.*/ }, null);
    expect(g.score).toBe(0);
    expect(g.checks).toHaveLength(1);
  });

  it('fails a short system prompt', () => {
    const g = gradeWorkflow({ systemPromptMinWords: 150 }, { name: 'x', systemPrompt: PROMPT, allowedTools: [], updates: 0 });
    expect(g.checks.find((c) => c.name.startsWith('system prompt'))?.passed).toBe(false);
  });
});
