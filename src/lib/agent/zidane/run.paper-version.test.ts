import { getTableName, type Table } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A run that edited a paper saves a version of it when it ends, also when it
 * fails or is stopped: its edits stay in the paper, and the run's entry in
 * editedByRun is taken. The database is a recording stub (as
 * run.reply-connection.test.ts); the agent edits a paper, then fails or answers.
 */

const ORG = '00000000-0000-0000-0000-0000000000b4';
const RUN = 'run-1';
const QUEUED = 'run-2';
const SESSION = 'sess-1';

const dialect = new PgDialect();
const runUpdates = vi.hoisted(() => [] as { status?: string; where: string; params: unknown[] }[]);
// The run's status when its own process writes its terminal one: what that write's guard sees.
const current = vi.hoisted(() => ({ status: 'running' }));
const claim = vi.hoisted(() => ({ surface: 'chat' }));

vi.mock('@/lib/db', () => {
  const name = (table: unknown) => getTableName(table as Table);
  const selectRows = (table: string, fields: string[]): unknown[] => {
    if (table === 'runs' && fields.includes('messageId')) return [{ id: QUEUED, userId: 'u-2', messageId: 'm-2', dashboardId: null, workflowId: null }];
    if (table === 'runs' && fields.length === 1 && fields[0] === 'status') return [{ status: current.status }];
    if (table === 'messages' && fields.includes('createdByUserId')) return [{ content: 'And last month?', metadata: null, createdByUserId: 'u-2' }];
    if (table === 'messages') return [{ id: 'm-2', role: 'user', content: 'And last month?', metadata: null }];
    if (table === 'sessions') return [{ userId: 'u-1', isBuilder: false }];
    return [];
  };
  const chain = (rows: () => unknown, onWhere?: (cond: never) => void): object =>
    new Proxy(() => {}, {
      get: (_t, prop) =>
        prop === 'then'
          ? (resolve: (v: unknown) => void) => resolve(rows())
          : (...args: unknown[]) => {
              if (prop === 'where') onWhere?.(args[0] as never);
              return chain(rows, onWhere);
            },
    });
  const db = {
    select: (fields: Record<string, unknown> = {}) => ({
      from: (table: unknown) => chain(() => selectRows(name(table), Object.keys(fields))),
    }),
    update: (table: unknown) => ({
      set: (values: { status?: string }) => {
        if (name(table) !== 'runs') return chain(() => []);
        if (values.status === 'running') return chain(() => [{ id: RUN, surface: claim.surface, orgId: ORG }]);
        const write = { status: values.status, where: '', params: [] as unknown[] };
        runUpdates.push(write);
        // The terminal write matches only if its guard admits the run's current status.
        const admits = () => {
          const listed = write.params.includes(current.status);
          // `in (…)` admits the statuses listed; `not in (…)` and `<>` the others.
          return / in \(/.test(write.where) && !/ not in \(/.test(write.where) ? listed : !listed;
        };
        return chain(
          () => (admits() ? [{ id: RUN }] : []),
          (cond) => Object.assign(write, (({ sql: where, params }) => ({ where, params }))(dialect.sqlToQuery(cond))),
        );
      },
    }),
    insert: (table: unknown) => ({
      values: (row: Record<string, unknown>) => {
        inserts.push({ table: name(table), row });
        return chain(() => []);
      },
    }),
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
  buildAgentProviders: async () => ({ provider: {}, model: 'm', targets: [{ catalogId: 'm', model: 'm', provider: 'anthropic', name: 'anthropic' }] }),
}));
vi.mock('@/lib/org-config/current', () => ({ getPromptConfig: async () => ({}), getOrgLlmSection: async () => undefined }));
vi.mock('../connectors/setup', () => ({ loadConnectorSetup: async () => ({ enabled: [] }), loadRuntimeTools: async () => [] }));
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
const extractSessionMemory = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../memory-extractor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../memory-extractor')>()),
  extractSessionMemory,
}));
const inserts = vi.hoisted(() => [] as { table: string; row: Record<string, unknown> }[]);
const agent = vi.hoisted(() => ({ fails: false }));
// The runs that edited paper-1, as the edit module keeps them.
const edited = vi.hoisted(() => new Set<string>());
vi.mock('@/lib/paper/edit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/paper/edit')>()),
  takePapersEditedBy: (runId: string) => (edited.delete(runId) ? ['paper-1'] : []),
}));
const saveVersion = vi.hoisted(() => vi.fn(async () => 'version-1'));
vi.mock('@/lib/paper/sync', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/paper/sync')>()), saveVersion }));
vi.mock('zidane', async (importOriginal) => ({
  ...(await importOriginal<typeof import('zidane')>()),
  // An agent that edits a paper (as edit_paper's mutatePaper records it), then answers or fails.
  createAgent: () => ({
    run: async ({ hooks }: { hooks: Record<string, (h: unknown) => unknown> }) => {
      edited.add(RUN);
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
// The connections the run's run_sql calls ran on, as their results named them.
const ranOn = vi.hoisted(() => [] as (string | undefined)[]);
vi.mock('@/lib/artifacts/sql', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/artifacts/sql')>();
  return {
    ...actual,
    createRunQueryLog: () => {
      const log = actual.createRunQueryLog();
      for (const c of ranOn) log.record('SELECT 1', { limit: 500 }, { columns: ['A'], row_count: 1 }, c);
      return log;
    },
  };
});
const executeRun = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../run-manager', () => ({ executeRun }));

const { executeRunZidane } = await import('./run');

const execute = () => executeRunZidane({ runId: RUN, sessionId: SESSION, userId: 'u-1', message: 'Tighten the summary', history: [], snowflakeConn: null } as never);

beforeEach(() => {
  inserts.length = 0;
  runUpdates.length = 0;
  current.status = 'running';
  ranOn.length = 0;
  edited.clear();
  saveVersion.mockClear();
  agent.fails = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe("a run's paper versions", () => {
  it('are saved when the run answers', async () => {
    await execute();
    expect(saveVersion).toHaveBeenCalledTimes(1);
    expect(saveVersion).toHaveBeenCalledWith(expect.objectContaining({ paperId: 'paper-1', orgId: ORG, authorKind: 'agent', runId: RUN }));
  });

  it('are saved when the run fails after editing, and its entry is taken', async () => {
    agent.fails = true;
    await execute();
    expect(runUpdates.some((u) => u.status === 'failed')).toBe(true);
    expect(saveVersion).toHaveBeenCalledTimes(1);
    expect(saveVersion).toHaveBeenCalledWith(expect.objectContaining({ paperId: 'paper-1', runId: RUN }));
    expect(edited.has(RUN)).toBe(false);
  });
});
