import { describe, expect, it } from 'vitest';
import { allowedToolSet, canonicalToolName, RUN_SQL_TOOL, TOOL_ALIASES } from './tool-names';
import { chatTools, connectorForTool } from './connectors/registry';
import { ALL_CONNECTOR_TYPES } from './connectors/registry';

describe('tool names', () => {
  it('resolves query_snowflake to run_sql and leaves every other name alone', () => {
    expect(RUN_SQL_TOOL).toBe('run_sql');
    expect(canonicalToolName('query_snowflake')).toBe('run_sql');
    expect(canonicalToolName('run_sql')).toBe('run_sql');
    expect(canonicalToolName('describe_table')).toBe('describe_table');
    expect(canonicalToolName('constructor')).toBe('constructor');
  });

  it('maps every alias onto a tool a connector runs, and no alias is a tool itself', () => {
    for (const [old, current] of TOOL_ALIASES) {
      expect(connectorForTool(current), current).toBeDefined();
      expect(connectorForTool(old), old).toBeUndefined();
    }
  });

  it("gives a workflow saved with the old name its SQL tool", () => {
    const allowed = allowedToolSet(['query_snowflake', 'generate_chart']);
    expect(chatTools(ALL_CONNECTOR_TYPES).filter((t) => allowed.has(t.name)).map((t) => t.name)).toEqual(['run_sql', 'generate_chart']);
  });
});
