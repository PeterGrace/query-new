import type Anthropic from '@anthropic-ai/sdk';
import { BOLT_TOOL_PREFIX, boltToolDefinitions, BoltNotConnectedError, BoltUnavailableError, callBoltTool, listBoltTools, orgBoltStateStore, type BoltToolDefinition } from '../tools/bolt';
import { configOrEnvHealth } from './health';
import { connectorSettings } from './settings';
import type { Connector, ConnectorSetup, IntegrationsSection, RuntimeToolsContext } from './types';
import { withWriteAudit } from './write-audit';

// Bolt's MCP server, connected per org with OAuth (tools/bolt.ts). Its tools
// come from Bolt's tools/list, not from this file: loadTools reads them per run
// and they reach the agent as bolt_<name>. They act as the connecting admin's
// Bolt account for whoever runs, in runs that read text outsiders wrote, so
// by default only the read-only ones, in web chat (boltAccess). Each call to
// a write one is recorded in the org's audit log (write-audit.ts). None is
// concurrency-safe, so sub-agents get none.

/** Who a token refresh during a run is recorded under in the secrets audit. */
const SYSTEM_ACTOR = 'bolt-connector';
/** A run waits this long for tools/list before going on without Bolt's tools. */
const LIST_TIMEOUT_MS = 5_000;
/** A list this fresh is used without asking Bolt again. */
const FRESH_MS = 5 * 60_000;
/** On a failed tools/list, a list this recent stands in, so a blip doesn't change the tool list (the prompt cache's head). */
const STALE_MS = 60 * 60_000;
/** After a failed tools/list, runs this soon after don't ask Bolt again: they'd each wait out LIST_TIMEOUT_MS. */
const RETRY_AFTER_FAILURE_MS = 60_000;

/** Every tool Bolt listed, writes included (boltAccess picks per run), and when; failedAt: the last failed tools/list since. */
const listed = new Map<string, { defs: BoltToolDefinition[]; at: number; failedAt?: number }>();

/** The surfaces that are web chat: someone signed in at the app, where ask_user works. */
const WEB_CHAT_SURFACES = new Set(['chat', 'paper']);

/**
 * Which of Bolt's tools a run on `surface` gets. Read-only ones in web chat,
 * and on Slack and /mcp with allowSlackAndMcp; write ones (create, publish a
 * project) with allowWrites, and only in web chat, whatever else is set.
 * Never an eval's.
 */
export function boltAccess(config: IntegrationsSection['bolt'] | undefined, surface: string | null | undefined): { reads: boolean; writes: boolean } {
  const web = surface != null && WEB_CHAT_SURFACES.has(surface);
  const elsewhere = (surface === 'slack' || surface === 'mcp') && config?.allowSlackAndMcp === true;
  return { reads: web || elsewhere, writes: web && config?.allowWrites === true };
}

function boltConfig(setup: ConnectorSetup): IntegrationsSection['bolt'] | undefined {
  const settings = connectorSettings(setup, 'bolt');
  return settings.source === 'org-config' ? settings.config : undefined;
}

function served(defs: readonly BoltToolDefinition[], writes: boolean): Anthropic.Tool[] {
  return defs.filter((d) => d.readOnly || writes).map((d) => d.tool);
}

/** How many of Bolt's tools (tools/list) a web chat run gets under `config`, after the read-only gate: what connecting reports. */
export function webChatBoltToolCount(tools: Parameters<typeof boltToolDefinitions>[0], config: IntegrationsSection['bolt'] | undefined): number {
  return served(boltToolDefinitions(tools, { writes: true }), boltAccess(config, 'chat').writes).length;
}

/** Forgets the org's cached tool list (connect, disconnect). Per process. */
export function forgetBoltTools(orgId: string): void {
  listed.delete(orgId);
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

export const boltConnector: Connector = {
  type: 'bolt',
  tools: [],
  ownsTool: (name) => name.startsWith(BOLT_TOOL_PREFIX),
  async loadTools(setup: ConnectorSetup, orgId: string, run: RuntimeToolsContext): Promise<Anthropic.Tool[]> {
    // Throws when the stored config has Bolt off: loadRuntimeTools only asks enabled connectors.
    const access = boltAccess(boltConfig(setup), run.surface);
    if (!access.reads) return [];
    const cached = listed.get(orgId);
    const stale = () => (cached && Date.now() - cached.at < STALE_MS ? served(cached.defs, access.writes) : []);
    if (cached && Date.now() - cached.at < FRESH_MS) return served(cached.defs, access.writes);
    if (cached?.failedAt !== undefined && Date.now() - cached.failedAt < RETRY_AFTER_FAILURE_MS) return stale();
    try {
      const store = orgBoltStateStore(orgId, SYSTEM_ACTOR);
      const signal = AbortSignal.timeout(LIST_TIMEOUT_MS);
      const all = await withTimeout(listBoltTools(store, { timeoutMs: LIST_TIMEOUT_MS, signal }), LIST_TIMEOUT_MS);
      const defs = boltToolDefinitions(all, { writes: true });
      listed.set(orgId, { defs, at: Date.now() });
      const tools = served(defs, access.writes);
      // Once per fresh list, so a run with no Bolt tools says why. Left out for their schema: also a name taken twice, or past the tool cap or size budget.
      console.info(`[bolt] tools/list for org ${orgId}: ${all.length} listed, ${tools.length} given to this run, ${defs.length - tools.length} left out as not read-only, ${all.length - defs.length} left out for their schema`);
      return tools;
    } catch (err) {
      // An unreachable Bolt or an expired connection costs the run its Bolt tools, not the run.
      const why = err instanceof BoltNotConnectedError ? 'not connected, or the connection expired' : err instanceof BoltUnavailableError ? 'token refresh failed for now' : err instanceof Error ? err.message : String(err);
      console.warn(`[bolt] tools/list failed for org ${orgId}: ${why}`);
      if (err instanceof BoltNotConnectedError) {
        listed.delete(orgId);
        return [];
      }
      listed.set(orgId, { defs: cached?.defs ?? [], at: cached?.at ?? 0, failedAt: Date.now() });
      return stale();
    }
  },
  promptSection: () => undefined,
  async execute(name, toolInput, { connectors, orgId, userId, actingUserId, runId, signal, surface }) {
    // Checked again here, not only in the tool list: a run whose surface doesn't get Bolt can't reach it by name.
    const access = boltAccess(boltConfig(connectors), surface);
    if (!access.reads) throw new Error('Bolt tools are not available in this run');
    if (!orgId) throw new Error("Bolt tools need the run's org");
    const result = await withWriteAudit({ orgId, userId, actingUserId, runId }, { connector: 'bolt', tool: name }, (onCall) =>
      callBoltTool(orgBoltStateStore(orgId, SYSTEM_ACTOR), name, toolInput, { signal, writes: access.writes, onCall }),
    );
    return result.ok ? { type: 'data', data: result.data } : { type: 'error', error: typeof result.data === 'string' ? result.data : JSON.stringify(result.data) };
  },
  // No env fallback: only a stored config with the section on turns it on.
  health: async (stored, deploymentEnv) => configOrEnvHealth(stored, 'bolt', () => ['integrations.bolt'], deploymentEnv),
};
