import type Anthropic from '@anthropic-ai/sdk';
import { mcpServerSlug, mcpSlugOfTool, MCP_TOOL_PREFIX } from '@/lib/org-config/mcp-servers';
import { byteLength, type McpToolDefinition } from '../tools/mcp-tools';
import { callServerTool, listServerTools, mcpLogTag, serverToolDefinitions, type McpServerConfig } from '../tools/mcp';
import { configOrEnvHealth } from './health';
import { clientKey, connectorSettings } from './settings';
import type { Connector, ConnectorSetup, RuntimeToolsContext } from './types';
import { withWriteAudit } from './write-audit';

// Any MCP servers an admin lists under integrations.mcp.servers, each with a
// name of their choosing (tools/mcp.ts). Like Bolt's (connectors/bolt.ts),
// their tools come from each server's tools/list per run, as
// mcp_<slug>_<tool>, and by default only the read-only ones, in web chat
// (mcpAccess): they act with the server's credential for whoever runs, in
// runs that read text outsiders wrote. Each call to a write one is recorded
// in the org's audit log (write-audit.ts). None is concurrency-safe, so
// sub-agents get none. A server that can't be reached costs the run its
// tools, not the run.

/** A run waits this long for a server's tools/list before going on without its tools. */
const LIST_TIMEOUT_MS = 5_000;
/** A list this fresh is used without asking the server again. */
const FRESH_MS = 5 * 60_000;
/** On a failed tools/list, a list this recent stands in, so a blip doesn't change the tool list (the prompt cache's head). */
const STALE_MS = 60 * 60_000;
/** After a failed tools/list, runs this soon after don't ask the server again: they'd each wait out LIST_TIMEOUT_MS. */
const RETRY_AFTER_FAILURE_MS = 60_000;
/** Tools a run gets from all servers together; each server is also held to MAX_TOOLS (tools/mcp-tools.ts). */
export const MAX_RUN_TOOLS = 128;
/** What all servers' tool definitions may take together in a run; each server is also held to MAX_TOOL_DEFINITIONS_BYTES. */
export const MAX_RUN_TOOL_BYTES = 128 * 1024;

/** Every tool each server listed, writes included (mcpAccess picks per run), and when; by org and server settings. */
const listed = new Map<string, { defs: McpToolDefinition[]; at: number; failedAt?: number }>();

/** The surfaces that are web chat: someone signed in at the app, where ask_user works. */
const WEB_CHAT_SURFACES = new Set(['chat', 'paper']);

/**
 * Which of a server's tools a run on `surface` gets. Read-only ones in web
 * chat, and on Slack and /mcp with allowSlackAndMcp; write ones with
 * allowWrites, and only in web chat, whatever else is set. Never an eval's.
 */
export function mcpAccess(server: Pick<McpServerConfig, 'allowWrites' | 'allowSlackAndMcp'>, surface: string | null | undefined): { reads: boolean; writes: boolean } {
  const web = surface != null && WEB_CHAT_SURFACES.has(surface);
  const elsewhere = (surface === 'slack' || surface === 'mcp') && server.allowSlackAndMcp === true;
  return { reads: web || elsewhere, writes: web && server.allowWrites === true };
}

/** The org's enabled servers. Throws when the stored config has the connector off (connectorSettings). */
function enabledServers(setup: ConnectorSetup): McpServerConfig[] {
  const settings = connectorSettings(setup, 'mcp');
  return settings.source === 'org-config' ? settings.config.servers.filter((s) => s.enabled) : [];
}

/** Forgets every cached tool list. Per process; for tests. */
export function forgetMcpTools(): void {
  listed.clear();
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** A server's tool definitions, writes included: cached, or from its tools/list. Never throws. */
async function serverDefinitions(setup: ConnectorSetup, orgId: string, server: McpServerConfig): Promise<McpToolDefinition[]> {
  // The settings that decide what the list is; a rotated secret value keeps the list.
  const key = clientKey(orgId, server.name, server.url, server.tokenRef, server.authHeader);
  const cached = listed.get(key);
  const stale = () => (cached && Date.now() - cached.at < STALE_MS ? cached.defs : []);
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.defs;
  if (cached?.failedAt !== undefined && Date.now() - cached.failedAt < RETRY_AFTER_FAILURE_MS) return stale();
  const tag = mcpLogTag(server);
  try {
    const signal = AbortSignal.timeout(LIST_TIMEOUT_MS);
    const all = await withTimeout(listServerTools({ server, secrets: setup.secrets, hostPolicy: setup.hostPolicy }, { timeoutMs: LIST_TIMEOUT_MS, signal }), LIST_TIMEOUT_MS);
    const defs = serverToolDefinitions(server, all, { writes: true });
    listed.set(key, { defs, at: Date.now() });
    console.info(`[${tag}] tools/list for org ${orgId}: ${all.length} listed, ${defs.length} usable, ${defs.filter((d) => d.readOnly).length} read-only`);
    return defs;
  } catch (err) {
    console.warn(`[${tag}] tools/list failed for org ${orgId}: ${err instanceof Error ? err.message : String(err)}`);
    listed.set(key, { defs: cached?.defs ?? [], at: cached?.at ?? 0, failedAt: Date.now() });
    return stale();
  }
}

export const mcpConnector: Connector = {
  type: 'mcp',
  tools: [],
  ownsTool: (name) => name.startsWith(MCP_TOOL_PREFIX),
  async loadTools(setup: ConnectorSetup, orgId: string, run: RuntimeToolsContext): Promise<Anthropic.Tool[]> {
    const servers = enabledServers(setup).filter((s) => mcpAccess(s, run.surface).reads);
    const lists = await Promise.all(servers.map((s) => serverDefinitions(setup, orgId, s)));
    const tools: Anthropic.Tool[] = [];
    let bytes = 0;
    // In config order: a server listed first keeps its tools when the run's budget runs out.
    servers.forEach((server, i) => {
      const { writes } = mcpAccess(server, run.surface);
      for (const def of lists[i]) {
        if (!def.readOnly && !writes) continue;
        const size = byteLength(def.tool.description ?? '') + byteLength(def.tool.input_schema);
        if (tools.length >= MAX_RUN_TOOLS || bytes + size > MAX_RUN_TOOL_BYTES) {
          console.warn(`[${mcpLogTag(server)}] leaving out tool ${def.mcpName}: the MCP servers' tools before it fill the run's ${MAX_RUN_TOOLS} tools or ${MAX_RUN_TOOL_BYTES} bytes`);
          continue;
        }
        bytes += size;
        tools.push(def.tool);
      }
    });
    return tools;
  },
  promptSection: () => undefined,
  async execute(name, toolInput, { connectors, orgId, userId, actingUserId, runId, signal, surface, mcpSessions }) {
    const slug = mcpSlugOfTool(name);
    const server = enabledServers(connectors).find((s) => mcpServerSlug(s.name) === slug);
    if (!server) throw new Error(`No enabled MCP server has the tool ${name}`);
    // Checked again here, not only in the tool list: a run whose surface doesn't get the server can't reach it by name.
    const access = mcpAccess(server, surface);
    if (!access.reads) throw new Error(`${server.name}'s tools are not available in this run`);
    if (!orgId) throw new Error("MCP server tools need the run's org");
    const result = await withWriteAudit({ orgId, userId, actingUserId, runId }, { connector: 'mcp', tool: name, server: server.name }, (onCall) =>
      callServerTool({ server, secrets: connectors.secrets, hostPolicy: connectors.hostPolicy }, name, toolInput, { signal, writes: access.writes, sessions: mcpSessions, onCall }),
    );
    return result.ok ? { type: 'data', data: result.data } : { type: 'error', error: typeof result.data === 'string' ? result.data : JSON.stringify(result.data) };
  },
  // No env fallback: only a stored config with the section on turns it on.
  health: async (stored, deploymentEnv) => configOrEnvHealth(stored, 'mcp', () => ['integrations.mcp'], deploymentEnv),
};
