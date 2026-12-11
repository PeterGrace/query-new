import { getTableName, type Table } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Which runs get Bolt's tools (connectors/bolt.ts, boltAccess), through the
 * real loadRuntimeTools and Bolt connector: plain web chat gets the read-only
 * ones, the write ones only with integrations.bolt.allowWrites; Slack and /mcp
 * runs get none unless allowSlackAndMcp, and then never a write; evals,
 * workflows and the builder get none. Bolt itself (tools/list, tools/call) is
 * stubbed, and so is the database; the agent records its tools and calls a
 * write tool when it has one.
 */

const ORG = '00000000-0000-0000-0000-0000000000b7';
const RUN = 'run-1';
const SESSION = 'sess-1';

const claim = vi.hoisted(() => ({ surface: 'chat' }));
const bolt = vi.hoisted(() => ({ config: {} as Record<string, unknown> }));
const seen = vi.hoisted(() => ({ ran: false, tools: [] as string[], call: '' }));

vi.mock('@/lib/db', () => {
  const name = (table: unknown) => getTableName(table as Table);
  const selectRows = (table: string): unknown[] => {
    if (table === 'workflows') return [{ systemPrompt: 'You are the projects agent.', allowedTools: ['bolt_list_projects', 'bolt_create_project'] }];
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
  loadConnectorSetup: async () => ({ enabled: new Set(['bolt']), config: { integrations: { bolt: { enabled: true, ...bolt.config } } } }),
}));
const object = { type: 'object' as const, properties: {} };
const callBoltTool = vi.hoisted(() => vi.fn(async () => ({ ok: true, data: 'created' })));
vi.mock('../tools/bolt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../tools/bolt')>()),
  listBoltTools: async () => [
    { name: 'list_projects', inputSchema: object, annotations: { readOnlyHint: true } },
    { name: 'create_project', inputSchema: object, annotations: { readOnlyHint: false } },
  ],
  callBoltTool,
  orgBoltStateStore: () => ({}),
}));
vi.mock('../mcp-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../mcp-server')>()),
  getAllTools: async () => [],
}));
vi.mock('../prompts/chat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts/chat')>()),
  analyticsSystemPrompt: () => 'system',
}));
vi.mock('../builder-prompt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../builder-prompt')>()),
  builderSystemPrompt: () => 'builder',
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
      seen.ran = true;
      seen.tools = Object.keys(tools).filter((t) => t.startsWith('bolt_'));
      if (tools.bolt_create_project) seen.call = JSON.stringify(await tools.bolt_create_project.execute({}, { callId: 'c1', reportStructured: () => {} }));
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
const { forgetBoltTools } = await import('../connectors/bolt');

const run = async (surface: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
  claim.surface = surface;
  bolt.config = config;
  seen.ran = false;
  await executeRunZidane({ runId: RUN, sessionId: SESSION, userId: 'u-1', message: 'Make a project of last week', history: [], snowflakeConn: null, ...extra } as never);
  // An empty list means something only if the run got as far as the agent.
  expect(seen.ran).toBe(true);
  return seen.tools;
};

beforeEach(() => {
  forgetBoltTools(ORG);
  seen.tools = [];
  seen.call = '';
  callBoltTool.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe("Bolt's tools in runs", () => {
  it('web chat gets the read-only ones by default', async () => {
    expect(await run('chat')).toEqual(['bolt_list_projects']);
    expect(callBoltTool).not.toHaveBeenCalled();
  });

  it('web chat gets the write ones with allowWrites, and calls them as a run that may write', async () => {
    expect((await run('chat', { allowWrites: true })).sort()).toEqual(['bolt_create_project', 'bolt_list_projects']);
    expect(callBoltTool).toHaveBeenCalledWith(expect.anything(), 'bolt_create_project', {}, expect.objectContaining({ writes: true }));
    expect(seen.call).toContain('created');
  });

  it.each(['slack', 'mcp'])('a %s run gets none, even with allowWrites', async (surface) => {
    expect(await run(surface, { allowWrites: true })).toEqual([]);
  });

  it.each(['slack', 'mcp'])('a %s run gets the read-only ones with allowSlackAndMcp, never a write', async (surface) => {
    expect(await run(surface, { allowSlackAndMcp: true, allowWrites: true })).toEqual(['bolt_list_projects']);
    expect(callBoltTool).not.toHaveBeenCalled();
  });

  it('an eval run gets none, whatever its row names', async () => {
    expect(await run('chat', { allowWrites: true, allowSlackAndMcp: true }, { dryRunLinear: true })).toEqual([]);
    expect(await run('eval', { allowWrites: true, allowSlackAndMcp: true })).toEqual([]);
  });

  it("a saved workflow's run gets none, even one that lists them", async () => {
    expect(await run('workflow', { allowWrites: true }, { workflowId: 'w-1' })).toEqual([]);
  });

  it('the builder gets none', async () => {
    expect(await run('builder', { allowWrites: true }, { isBuilder: true })).toEqual([]);
  });
});
