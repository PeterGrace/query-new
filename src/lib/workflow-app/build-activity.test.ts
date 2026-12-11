import { describe, expect, it } from 'vitest';
import { estimateTypingMs, initialBuildActivity, reduceBuildActivity, TYPING, type BuildEvent } from './build-activity';

const run = (events: BuildEvent[]) => events.reduce(reduceBuildActivity, initialBuildActivity);

describe('reduceBuildActivity', () => {
  it('ignores tool events outside a run', () => {
    expect(run([{ type: 'tool_use', toolName: 'list_tables' }])).toEqual(initialBuildActivity);
  });

  it('explores on a query by either name of the SQL tool', () => {
    for (const toolName of ['run_sql', 'query_snowflake']) {
      const s = run([{ type: 'start' }, { type: 'tool_use', toolName, input: { sql: 'SELECT 1' } }]);
      expect(s.phase).toBe('exploring');
      expect(s.steps).toMatchObject([{ label: 'Running query SELECT 1' }]);
    }
  });

  it('moves through phases as the builder works', () => {
    let s = run([{ type: 'start' }, { type: 'tool_use', toolName: 'describe_table', input: { table: 'T' } }]);
    expect(s.phase).toBe('exploring');
    expect(s.steps).toMatchObject([{ label: 'Describing table T', status: 'running' }]);

    s = reduceBuildActivity(s, { type: 'tool_result', toolName: 'describe_table', isError: false });
    s = reduceBuildActivity(s, { type: 'tool_use', toolName: 'save_app_query', input: { name: 'kpis' } });
    expect(s.phase).toBe('wiring');
    // A saved query usually precedes the (silent) file generation.
    s = reduceBuildActivity(s, { type: 'tool_result', toolName: 'save_app_query', isError: false });
    expect(s.phase).toBe('writing');
    expect(s.writing).toBeNull();

    s = reduceBuildActivity(s, {
      type: 'tool_use',
      toolName: 'write_app_files',
      input: { files: [{ path: 'src/App.tsx', contents: 'x' }, { path: 42 }] },
    });
    expect(s.phase).toBe('writing');
    expect(s.writing).toEqual([{ path: 'src/App.tsx', contents: 'x' }]);
    expect(s.writeSeq).toBe(1);

    s = reduceBuildActivity(s, { type: 'tool_result', toolName: 'write_app_files', isError: false });
    expect(s.phase).toBe('rendering');
    s = reduceBuildActivity(s, { type: 'rendered' });
    expect(s.phase).toBe('writing');
    expect(s.writing).toBeNull();

    s = reduceBuildActivity(s, { type: 'end' });
    expect(s.active).toBe(false);
    expect(s.steps.every((x) => x.status !== 'running')).toBe(true);
  });

  it('settles the matching tool when calls run in parallel', () => {
    const s = run([
      { type: 'start' },
      { type: 'tool_use', toolName: 'describe_table', input: { table: 'A' } },
      { type: 'tool_use', toolName: 'query_snowflake', input: { sql: 'select 1' } },
      { type: 'tool_result', toolName: 'query_snowflake', isError: true },
    ]);
    expect(s.steps.map((x) => x.status)).toEqual(['running', 'error']);
  });

  it('keeps only the latest steps', () => {
    const events: BuildEvent[] = [{ type: 'start' }];
    for (let i = 0; i < 10; i++) events.push({ type: 'tool_use', toolName: 'list_tables' });
    expect(run(events).steps).toHaveLength(6);
  });

  it('a failed write does not claim to be rendering', () => {
    const s = run([
      { type: 'start' },
      { type: 'tool_use', toolName: 'write_app_files', input: { files: [] } },
      { type: 'tool_result', toolName: 'write_app_files', isError: true },
    ]);
    expect(s.phase).toBe('writing');
  });
});

describe('anticipated writing', () => {
  it('does not anticipate while another tool is still running', () => {
    const s = run([
      { type: 'start' },
      { type: 'tool_use', toolName: 'save_app_query', input: { name: 'a' } },
      { type: 'tool_use', toolName: 'save_app_query', input: { name: 'b' } },
      { type: 'tool_result', toolName: 'save_app_query', isError: false },
    ]);
    expect(s.phase).toBe('wiring');
  });

  it('a failed query save does not claim to be writing', () => {
    const s = run([
      { type: 'start' },
      { type: 'tool_use', toolName: 'save_app_query', input: { name: 'a' } },
      { type: 'tool_result', toolName: 'save_app_query', isError: true },
    ]);
    expect(s.phase).toBe('wiring');
  });

  it('estimates typing time per file, capped', () => {
    expect(estimateTypingMs([{ contents: 'x'.repeat(30) }])).toBe(10 + TYPING.pauseMs);
    expect(estimateTypingMs([{ contents: 'x'.repeat(1e6) }, { contents: '' }])).toBe(TYPING.maxMsPerFile + 2 * TYPING.pauseMs);
  });
});
