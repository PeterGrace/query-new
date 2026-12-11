import { describe, expect, it, vi } from 'vitest';
import { ALL_CONNECTOR_TYPES } from '../connectors/registry';
import { pooledSnowflakeClient } from '@/lib/warehouse/adapters/snowflake';

/**
 * query_snowflake when the run's org is over a warehouse limit: through the
 * agent's tool dispatch (executeTool, which runs every agent's tools, the runs
 * MCP's run_analysis starts included), the real runQuery and withQueryLog. The
 * limit check and the history write are mocked; nothing reaches the warehouse.
 */

const message = 'Your organization has run 1,000 warehouse queries in the last hour, its limit of 1,000 an hour. Try again in a few minutes.';
const inserted = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('@/lib/db', () => ({
  getPool: () => ({ waitingCount: 0, totalCount: 1, idleCount: 1, options: { max: 10 } }),
  db: { insert: () => ({ values: (row: Record<string, unknown>) => (inserted.push(row), Promise.resolve()) }) },
}));
// Table access by role is table-access.test.ts's; no org here sets tableAccess.
vi.mock('@/lib/warehouse/table-access', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/warehouse/table-access')>()), assertTableAccess: async () => {} }));
vi.mock('@/lib/warehouse/warehouse-limits', async () => {
  const { WarehouseLimitError } = await import('@/lib/warehouse/query-errors');
  return {
    admitWarehouseQuery: async () => { throw new WarehouseLimitError('warehouseQueriesPerHour', message); },
    noteWarehouseQueryDuration: () => {},
  };
});

const { executeTool, formatToolResult } = await import('../mcp-server');

describe('query_snowflake over the org warehouse limit', () => {
  it("returns the limit's message as the tool error, without running the query, and logs the refusal", async () => {
    const execute = vi.fn();
    const result = await executeTool('query_snowflake', { sql: 'SELECT 1' }, {
      connectors: { config: undefined, deploymentEnv: true, secrets: async () => '', enabled: ALL_CONNECTOR_TYPES },
      snowflakeConnection: pooledSnowflakeClient({ execute } as never),
      userId: 'user-1',
      orgId: 'org-a',
      runId: 'run-1',
    });

    expect(result).toEqual({ type: 'error', error: message });
    expect(formatToolResult(result)).toBe(`Error: ${message}`);
    expect(execute).not.toHaveBeenCalled();
    expect(inserted).toEqual([expect.objectContaining({ orgId: 'org-a', runId: 'run-1', purpose: 'agent-run', errorCode: 'refused-by-limit' })]);
  });
});
