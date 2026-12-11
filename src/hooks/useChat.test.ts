import { describe, it, expect } from 'vitest';
import { toolActivityLabel } from './useChat';

// Labels must read the field names the tool schemas actually use
// (src/lib/agent/tools/*.ts), or every row collapses to the bare verb.
describe('toolActivityLabel', () => {
  it('names the table being described', () => {
    expect(toolActivityLabel('describe_table', { table: 'MARTS.FCT_ARR' })).toBe('Describing table MARTS.FCT_ARR');
  });

  it('shows the SQL being run', () => {
    expect(toolActivityLabel('query_snowflake', { sql: 'SELECT 1' })).toBe('Running query SELECT 1');
  });

  it('shows the dbt file path', () => {
    expect(toolActivityLabel('get_dbt_file', { path: 'models/x.sql' })).toBe('Reading dbt file models/x.sql');
  });
});
