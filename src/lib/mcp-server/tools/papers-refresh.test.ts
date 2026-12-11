import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ResolvedToken } from '../tokens';

// An MCP-created SQL block, refreshed: create_paper through the real
// insert_paper_block into the real Refresh route. The DB, the paper's document
// and the warehouses are mocked; each test reads which connection Refresh ran on.

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const ARTIFACT_ID = '22222222-2222-4222-8222-222222222222';
const artifactRows: Record<string, unknown>[] = [];
const updates: Record<string, unknown>[] = [];

vi.mock('@/lib/db', () => ({
  db: {
    insert: () => ({
      values: (values: Record<string, unknown>) => ({
        returning: async () => {
          artifactRows.push({ id: ARTIFACT_ID, ...values });
          return [{ id: ARTIFACT_ID }];
        },
      }),
    }),
    select: () => {
      const c: Record<string, unknown> = { from: () => c, where: () => c, then: (resolve: (v: unknown) => unknown) => Promise.resolve(artifactRows.slice(-1)).then(resolve) };
      return c;
    },
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            updates.push(values);
            return [{ id: ARTIFACT_ID }];
          },
        }),
      }),
    }),
    delete: () => ({ where: async () => {} }),
  },
}));
vi.mock('@/lib/db/org-context', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/db/org-context')>()), runWithOrg: (_org: string, fn: () => unknown) => fn() }));
vi.mock('../rate-limit', () => ({ admitMcpCall: vi.fn(async () => ({ allowed: true, auditId: 'audit1' })) }));
vi.mock('../audit', () => ({ recordInvocation: vi.fn(async () => {}), settleInvocation: vi.fn(async () => {}) }));
vi.mock('@/lib/audit', () => ({ recordAuditEventBestEffort: vi.fn(async () => {}) }));
vi.mock('@/lib/paper/service', () => ({
  createPaper: vi.fn(async () => ({ id: PAPER_ID, title: 'T', viewAccess: 'private' })),
  listPapers: vi.fn(),
  paperUrl: (base: string, id: string) => `${base}/paper/${id}`,
}));
vi.mock('@/lib/paper/access', () => ({
  loadOwnOrgPaper: async () => ({ paper: { id: PAPER_ID, orgId: 'org1', sessionId: 's1', userId: 'u1' }, access: { canEdit: true, canComment: true } }),
}));
const insertPaperNode = vi.fn(async (..._args: unknown[]) => ({ op: 'insert', ok: true, blockIds: ['b1'] }));
vi.mock('@/lib/paper/edit', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/paper/edit')>()), insertPaperNode }));
const listRunConnections = vi.fn();
vi.mock('@/lib/warehouse/run-connections', () => ({ listRunConnections }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => ({ id: 'u1', email: 'u@acme.com' })) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org1') }));
const resolveWarehouse = vi.fn(async (_ctx: unknown, id?: string, chosen?: { id?: string }) => {
  if (chosen) chosen.id = id ?? 'warehouse';
  return { id: 'conn' };
});
vi.mock('@/lib/warehouse/adapters/snowflake/resolve', () => ({ resolveWarehouse }));
const pgClient = { runQuery: vi.fn(), close: vi.fn(async () => {}) };
const getConnection = vi.fn(async (_org: string, id: string) => ({ id, type: 'postgres', settings: {}, secrets: {}, adapter: { connect: async () => pgClient } }));
vi.mock('@/lib/warehouse/connections', () => ({ getConnection }));
vi.mock('@/lib/orgs/platform', () => ({ hostPolicyForOrg: () => ({ allowPrivate: false }) }));
const executeQuerySnowflake = vi.fn(async () => ({ raw: { columns: ['m', 'n'], rows: [{ m: 'Feb', n: 2 }], row_count: 1, execution_time_ms: 1 }, model: {} }));
vi.mock('@/lib/agent/tools/snowflake', () => ({ executeQuerySnowflake, QUERY_DEFAULT_LIMIT: 500 }));

const { registerPaperTools } = await import('./papers');
const { POST } = await import('@/app/api/papers/[id]/blocks/run/route');

const AUTH: ResolvedToken = { tokenId: 't1', userId: 'u1', email: 'u@acme.com', orgId: 'org1' };
type Cb = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;
const registered: Record<string, Cb> = {};
registerPaperTools({ registerTool: (name: string, _config: unknown, cb: Cb) => { registered[name] = cb; } } as unknown as McpServer, AUTH, 'https://q.test', { ip: null, userAgent: null });

const conn = (id: string, type: 'snowflake' | 'postgres', isDefault = false) => ({ id, label: id, type, dialect: type, default: isDefault, scope: [] });
const chart = { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n', title: 'N' };
const SQL = 'SELECT m, n FROM t';

/** Refresh as DataBlockView sends it, from the block create_paper wrote. */
async function refresh() {
  const [, at] = insertPaperNode.mock.calls[0] as [unknown, { node: { attrs: Record<string, unknown> } }];
  const { sql, kind, payload, artifactId, connectionId } = at.node.attrs;
  return POST(
    new NextRequest(`http://localhost/api/papers/${PAPER_ID}/blocks/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql, kind, payload, artifactId, connectionId }) }),
    { params: Promise.resolve({ id: PAPER_ID }) },
  );
}

beforeEach(() => {
  artifactRows.length = 0;
  updates.length = 0;
  insertPaperNode.mockClear();
  resolveWarehouse.mockClear();
  getConnection.mockClear();
  executeQuerySnowflake.mockClear();
  listRunConnections.mockReset().mockResolvedValue([conn('warehouse', 'snowflake', true), conn('finance', 'snowflake'), conn('app_db', 'postgres')]);
});

describe('MCP SQL block to Refresh', () => {
  it('refreshes on the non-default Snowflake the client named, not the default', async () => {
    await registered.create_paper({ title: 'T', blocks: [{ kind: 'chart', chart, sql: SQL, connection: 'finance' }] });
    expect(artifactRows[0]).toMatchObject({ query: SQL, connectionId: 'finance' });
    const res = await refresh();
    expect(res.status).toBe(200);
    expect(resolveWarehouse).toHaveBeenCalledWith(expect.anything(), 'finance', expect.anything(), expect.anything());
    expect(updates).toMatchObject([{ connectionId: 'finance' }]);
  });

  it('refreshes a block on a Postgres connection through its adapter', async () => {
    const created = await registered.create_paper({ title: 'T', blocks: [{ kind: 'chart', chart, sql: SQL, connection: 'app_db' }] });
    expect(JSON.parse(created.content[0].text).blocks_added).toBe(1);
    const res = await refresh();
    expect(res.status).toBe(200);
    expect(getConnection).toHaveBeenCalledWith('org1', 'app_db');
    expect(resolveWarehouse).not.toHaveBeenCalled();
    expect(executeQuerySnowflake).toHaveBeenCalledWith(pgClient, expect.anything(), expect.objectContaining({ connectionId: 'app_db' }), expect.anything());
  });

  it('refuses SQL without a connection, or with one the org lacks, writing nothing', async () => {
    for (const block of [{ kind: 'chart', chart, sql: SQL }, { kind: 'chart', chart, sql: SQL, connection: 'someone_elses' }]) {
      const res = await registered.create_paper({ title: 'T', blocks: [block] });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toMatch(/^blocks\[0\]\.connection: /m);
    }
    expect(artifactRows).toEqual([]);
    expect(insertPaperNode).not.toHaveBeenCalled();
  });
});
