import { getTableName, type Table } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A run's generic MCP tool calls share the run's MCP sessions
 * (tools/mcp.ts, McpRunSessions), which the run closes when it ends,
 * answered or failed, and which no other run gets. The servers' tools/list
 * and tools/call are stubbed, and so is the database (as
 * run.bolt-tools.test.ts); the agent calls a server's tool twice.
 */

const ORG = '00000000-0000-0000-0000-0000000000b8';
const RUN = 'run-1';
const SESSION = 'sess-1';

const claim = vi.hoisted(() => ({ surface: 'chat' }));
const agent = vi.hoisted(() => ({ fails: false, ran: false }));

vi.mock('@/lib/db', () => {
  const name = (table: unknown) => getTableName(table as Table);
  const selectRows = (table: string): unknown[] => {
    if (table === 'sessions') return [{ userId: 'u-1', isBuilder: false }];
    return [];
  };
  const chain = (rows: () => unknown): object =>
    new Proxy(() => {}, {
      get: (_t, prop) => (prop === 'then' ? (resolve: (v: unknown) => void) => resolve(rows()) : () => chain(rows)),
    });
  const db = {
    select: () => ({ from: (table: unknown) => chain(() => selectRows(name(table))) }),
    update: (table: unknown) => ({
      set: (values: { status?: string }) =>
        chain(() => (name(table) === 'runs' && values.status === 'running' ? [{ id: RUN, surface: claim.surface, orgId: ORG }] : name(table) === 'runs' ? [{ id: RUN }] : [])),
    }),
    insert: () => ({ values: () => chain(() => []) }),
  };
  const client = { query: async () => ({ rows: [] }), release: () => {} };
  return { db, getPool: () => ({ connect: async () => client }) };
});
vi.mock('@/lib/db/org-context', () => ({ bindOrg: () => {}, runCrossOrg: (_why: string, fn: () => unknown) => fn() }));
vi.mock('@/lib/orgs/status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orgs/status')>()),
  isOrgActive: async () => true,
}));
vi.mock('../provider-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../provider-config')>()),
  getLlmProviderConfig: async () => ({ provider: 'anthropic', defaultModel: 'm', models: [] }),
  agentRunModel: () => 'm',
  resolveModelId: () => 'm',
  buildAgentProviders: async () => ({ provider: {}, model: 'm', targets: [{ catalogId: 'm', model: 'm', provider: 'anthropic', name: 'anthropic' }] }),
}));
vi.mock('@/lib/org-config/current', () => ({ getPromptConfig: async () => ({}), getOrgLlmSection: async () => undefined }));
// The real loadRuntimeTools, over a setup with Bolt on.
vi.mock('../connectors/setup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../connectors/setup')>()),
  loadConnectorSetup: async () => ({
    enabled: new Set(['mcp']),
    secrets: async () => 'token',
    config: { integrations: { mcp: { enabled: true, servers: [{ name: 'Acme Docs', url: 'https://docs.acme.com/mcp', enabled: true }] } } },
  }),
}));
const object = { type: 'object' as const, properties: {} };
// The sessions each call ran on, and each McpRunSessions' close() calls.
const calledWith = vi.hoisted(() => [] as unknown[]);
const closed = vi.hoisted(() => [] as unknown[]);
vi.mock('../tools/mcp', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tools/mcp')>();
  class RecordedSessions extends actual.McpRunSessions {
    override async close() {
      closed.push(this);
      return super.close();
    }
  }
  return {
    ...actual,
    McpRunSessions: RecordedSessions,
    listServerTools: async () => [{ name: 'search', inputSchema: object, annotations: { readOnlyHint: true } }],
    callServerTool: vi.fn(async (_conn: unknown, _name: string, _args: unknown, opts: { sessions?: unknown }) => {
      calledWith.push(opts.sessions);
      return { ok: true, data: 'found' };
    }),
  };
});
vi.mock('../mcp-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../mcp-server')>()),
  getAllTools: async () => [],
}));
vi.mock('../prompts/chat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts/chat')>()),
  analyticsSystemPrompt: () => 'system',
}));
vi.mock('../tools/config-proposal', () => ({ runGetsConfigProposalTool: async () => false }));
vi.mock('../tools/github', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../tools/github')>()),
  withMetricsDocsDescription: (tools: unknown) => tools,
}));
vi.mock('../memory-extractor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../memory-extractor')>()),
  extractSessionMemory: vi.fn(async () => {}),
}));
vi.mock('zidane', async (importOriginal) => ({
  ...(await importOriginal<typeof import('zidane')>()),
  createAgent: ({ tools }: { tools: Record<string, { execute: (input: unknown, ctx: unknown) => Promise<unknown> }> }) => ({
    run: async ({ hooks }: { hooks: Record<string, (h: unknown) => unknown> }) => {
      agent.ran = true;
      for (const callId of ['c1', 'c2']) await tools.mcp_acmedocs_search.execute({ q: 'x' }, { callId, reportStructured: () => {} });
      if (agent.fails) throw new Error('provider overloaded');
      await hooks['stream:text']({ turnId: 't1', delta: 'Done.' });
      await hooks['turn:after']({ turnId: 't1', usage: { finishReason: 'stop' } });
    },
    destroy: async () => {},
    steer: () => true,
  }),
}));
vi.mock('@/lib/slack/notify-run', () => ({ notifyRunComplete: vi.fn() }));
vi.mock('@/lib/slack/queued-reply', () => ({ postQueuedSlackReply: vi.fn(async () => {}) }));
vi.mock('@/lib/warehouse/adapters/snowflake/resolve', () => ({ resolveWarehouse: vi.fn(async () => null), isWarehouseConfigured: vi.fn(async () => false) }));
vi.mock('../run-manager', () => ({ executeRun: vi.fn(async () => {}) }));

const { executeRunZidane } = await import('./run');
const { forgetMcpTools } = await import('../connectors/mcp');

const run = async () => {
  agent.ran = false;
  await executeRunZidane({ runId: RUN, sessionId: SESSION, userId: 'u-1', message: 'Search the docs', history: [], snowflakeConn: null } as never);
  expect(agent.ran).toBe(true);
};

beforeEach(() => {
  forgetMcpTools();
  calledWith.length = 0;
  closed.length = 0;
  agent.fails = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

describe("a run's MCP sessions", () => {
  it("are shared by the run's calls and closed when it answers", async () => {
    await run();
    expect(calledWith).toHaveLength(2);
    expect(calledWith[0]).toBeDefined();
    expect(calledWith[1]).toBe(calledWith[0]);
    expect(closed).toEqual([calledWith[0]]);
  });

  it('are closed when the run fails', async () => {
    agent.fails = true;
    await run();
    expect(calledWith).toHaveLength(2);
    expect(closed).toEqual([calledWith[0]]);
  });

  it("are not another run's", async () => {
    await run();
    await run();
    expect(calledWith).toHaveLength(4);
    expect(calledWith[2]).not.toBe(calledWith[0]);
    expect(closed).toEqual([calledWith[0], calledWith[2]]);
  });
});
