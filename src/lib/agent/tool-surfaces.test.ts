import { describe, it, expect, vi } from 'vitest';
import {
  executeTool,
  getAllTools,
  getBuilderTools,
  getCertificationFixTools,
  getCertificationReviewTools,
  getDashboardTools,
  getMonitorTools,
  getPaperTools,
  staticTools,
} from './mcp-server';
import { CHAT_ONLY_PAPER_TOOLS, PAPER_TOOL_NAMES } from './tools/paper';
import { buildSubagentToolMap, buildZidaneToolMap, CONCURRENCY_SAFE_TOOLS } from './zidane/tools';
import { DASHBOARD_DATA_SOURCE_TOOLS, getDataSourceAdapter } from '@/lib/dashboards/data-sources';
import { toolActivityLabel } from '@/lib/tool-activity';
import { ALL_CONNECTOR_TYPES } from './connectors/registry';
import { RUN_SQL_TOOL, TOOL_ALIASES } from './tool-names';

// Pins everything the connector registry generates, as main produced it before
// the registry existed: the tool definitions each run mode sends the model
// (names, descriptions, schemas, order), how the zidane runtime treats each
// tool (parallel-safe, codemode direct call, structured output, sub-agent
// reach), what list_available_tools reports, the dashboard data sources and the
// activity labels. A change here changes what the model or the user sees.
// Every connector is on here; connectors/setup.test.ts covers turning them off.
// The org pack is a neutral one, whatever pack the build compiles in: one
// connector (query_example_db) after web, on the dashboard surface too, as a
// pack places its own (__fixtures__/example-pack.ts).
vi.mock('@org-pack/connectors', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('@org-pack/connector-prompts', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('#org-pack/connector-config', () => import('@/lib/org-config/__fixtures__/example-pack'));

const all = ALL_CONNECTOR_TYPES;
const connectors = { config: undefined, deploymentEnv: true, secrets: async () => '', enabled: all };

const surfaces = {
  chat: () => getAllTools(all),
  dashboard: async () => getDashboardTools(all),
  certificationFix: async () => getCertificationFixTools(all),
  certificationReview: async () => getCertificationReviewTools(all),
  builder: async () => getBuilderTools(all),
  paper: async () => getPaperTools(all),
  monitor: async () => getMonitorTools(all),
};

const dispatch = {
  userId: 'u1',
  runId: 'r1',
  orgId: 'o1',
  connectors,
  snowflakeConn: null,
  includeMemoryTool: true,
  includeAskUserTool: true,
  plan: { sessionId: 's1', artifactIds: () => [], seen: {} },
  includeScheduledQueryTool: true,
  includeConfigProposalTool: true,
  onSideEffect: async () => {},
};

async function allToolNames(): Promise<string[]> {
  const names = new Set<string>();
  for (const get of Object.values(surfaces)) for (const t of await get()) names.add(t.name);
  return [...names];
}

describe('tool surfaces', () => {
  it('offers the SQL tool by its current name only: an old name resolves, it is never a second tool', async () => {
    for (const [name, get] of Object.entries(surfaces)) {
      const names = (await get()).map((t) => t.name);
      expect(names.filter((n) => n === RUN_SQL_TOOL), name).toHaveLength(1);
      for (const old of TOOL_ALIASES.keys()) expect(names, name).not.toContain(old);
    }
    const map = buildZidaneToolMap(await getAllTools(all), dispatch);
    for (const old of TOOL_ALIASES.keys()) expect(Object.keys(map)).not.toContain(old);
  });

  it("gives plain chat read_paper, edit_paper and save_chat_as_paper only, and a paper's own chat every paper tool but that one", async () => {
    const paperNames = new Set<string>([...PAPER_TOOL_NAMES, ...CHAT_ONLY_PAPER_TOOLS]);
    expect((await getAllTools(all)).map((t) => t.name).filter((n) => paperNames.has(n))).toEqual(['read_paper', 'edit_paper', 'save_chat_as_paper']);
    const paper = (await getPaperTools(all)).map((t) => t.name);
    expect(paper.filter((n) => paperNames.has(n))).toEqual([...PAPER_TOOL_NAMES]);
    expect(paper).not.toContain('save_chat_as_paper');
    // Otherwise the same as chat, in the same order.
    expect(paper.filter((n) => !paperNames.has(n))).toEqual((await getAllTools(all)).map((t) => t.name).filter((n) => !paperNames.has(n)));
  });

  it('sends each run mode the same tool definitions', async () => {
    // Each definition once; a tool shared by several modes must be sent identically.
    const definitions: Record<string, unknown> = {};
    const order: Record<string, string[]> = {};
    for (const [name, get] of Object.entries(surfaces)) {
      const list = await get();
      order[name] = list.map((t) => t.name);
      for (const t of list) {
        if (definitions[t.name]) expect(t, `${t.name} in ${name}`).toEqual(definitions[t.name]);
        else definitions[t.name] = t;
      }
    }
    expect(staticTools).toEqual(await getAllTools(all));
    await expect(JSON.stringify({ order, definitions }, null, 2) + '\n').toMatchFileSnapshot('./__snapshots__/tool-surfaces.definitions.json');
  });

  it('gives each tool the same runtime flags', async () => {
    const out: Record<string, unknown> = {};
    for (const [name, get] of Object.entries(surfaces)) {
      const map = buildZidaneToolMap(await get(), dispatch);
      out[name] = {
        tools: Object.fromEntries(
          Object.entries(map).map(([tool, def]) => [
            tool,
            {
              concurrencySafe: typeof def.isConcurrencySafe === 'function' ? 'by-input' : def.isConcurrencySafe ?? false,
              directCall: def.callsNestedTools ?? false,
              outputSchema: def.spec.outputSchema ?? null,
            },
          ]),
        ),
        subagent: Object.keys(buildSubagentToolMap(map)),
      };
    }
    out.concurrencySafe = [...CONCURRENCY_SAFE_TOOLS];
    await expect(JSON.stringify(out, null, 2) + '\n').toMatchFileSnapshot('./__snapshots__/tool-surfaces.runtime.json');
  });

  it('lists the same tools for workflows', async () => {
    const res = await executeTool('list_available_tools', {}, { connectors });
    // Every tool a saved workflow can run (run.ts filters getAllTools()).
    if (res.type !== 'data') throw new Error(res.type);
    // Less the web chat's own save_chat_as_paper: a workflow's session is no chat to save.
    expect((res.data as { tools: { name: string }[] }).tools.map((t) => t.name)).toEqual((await getAllTools(all)).map((t) => t.name).filter((n) => !CHAT_ONLY_PAPER_TOOLS.includes(n)));
    await expect(JSON.stringify(res, null, 2) + '\n').toMatchFileSnapshot('./__snapshots__/tool-surfaces.list-available-tools.json');
  });

  it('offers the same dashboard data sources', async () => {
    const out = DASHBOARD_DATA_SOURCE_TOOLS.map((tool) => {
      const a = getDataSourceAdapter(tool)!;
      return { tool: a.tool, pushDown: a.pushDown ?? null, rateLimited: a.rateLimited ?? false };
    });
    await expect(JSON.stringify(out, null, 2) + '\n').toMatchFileSnapshot('./__snapshots__/tool-surfaces.data-sources.json');
  });

  it('labels every tool call the same way', async () => {
    const full = {
      table: 'MARTS.T',
      sql: 'SELECT ' + 'x, '.repeat(40) + 'y FROM t',
      chart_type: 'bar',
      path: 'models/a.sql',
      query: 'arr',
      url: 'https://example.com',
      command: 'view',
      kind: 'confirm_plan',
      task: 'Find  the\n' + 'z'.repeat(100),
      conversation_id: 'cnv_1',
      email: 'a@example.com',
      contact_id: 'crd_1',
      name: 'Q1',
      files: [{ path: 'src/a.tsx' }, { path: 'src/b.ts' }, { path: 'c.css' }, { path: 'd.json' }],
      type: 'kpi',
      title: 'ARR',
      step_id: 's2',
      status: 'in_progress',
    };
    const names = [...(await allToolNames()), 'memory', 'ask_user', 'create_scheduled_query', 'propose_config_edit', 'create_plan', 'update_plan_step', 'revise_plan', 'spawn', 'get_contact_conversations', 'not_a_tool'];
    const out = Object.fromEntries(
      names.map((n) => [n, { empty: toolActivityLabel(n), none: toolActivityLabel(n, {}), full: toolActivityLabel(n, full) }]),
    );
    await expect(JSON.stringify(out, null, 2) + '\n').toMatchFileSnapshot('./__snapshots__/tool-surfaces.activity-labels.json');
  });
});
