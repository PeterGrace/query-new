import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ErrorCode, McpError, ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { guardedFetch, type FetchLike } from '@/lib/net/guarded-fetch';
import { TENANT_HOST_POLICY, type HostPolicy } from '@/lib/net/host-policy';
import { mcpServerSlug, mcpServerToolPrefix } from '@/lib/org-config/mcp-servers';
import { noteSecretRead, withoutReadSecrets } from '../connectors/secret-redaction';
import type { IntegrationsSection, SecretResolver } from '../connectors/types';
import { cappedFetch, listAllTools, mcpToolDefinitions, mcpToolResult, type McpCallOptions, type McpTool, type McpToolDefinition, type OnToolCall } from './mcp-tools';

// Server-only: the MCP servers an admin lists under integrations.mcp.servers,
// over Streamable HTTP. Every request goes through guardedFetch under the
// org's host policy: the URL is the admin's to pick, so its host is checked
// before each request, the connection is pinned to the addresses that passed,
// and redirects are refused. The credential, when there is one, is an org
// secret (the schema refuses env refs) sent only to that server's URL.

export type McpServerConfig = NonNullable<IntegrationsSection['mcp']>['servers'][number];

/** One server, and what a connection to it needs. */
export interface McpConnection {
  server: McpServerConfig;
  secrets: SecretResolver;
  /** The org's (hostPolicyForOrg); the tenant policy when unset. */
  hostPolicy?: HostPolicy;
  /** For tests: replaces the guarded fetch. */
  fetch?: FetchLike;
}

/** Tag of a server's log lines: its slug, never its credential. */
export function mcpLogTag(server: McpServerConfig): string {
  return `mcp:${mcpServerSlug(server.name)}`;
}

/** The server's credential, if it has one, noted for redaction. */
async function readCredential({ server, secrets }: McpConnection): Promise<string | undefined> {
  if (!server.tokenRef) return undefined;
  const value = await secrets(server.tokenRef);
  noteSecretRead(value);
  return value;
}

function authHeaders(server: McpServerConfig, credential: string | undefined): Record<string, string> {
  if (credential === undefined) return {};
  return server.authHeader ? { [server.authHeader]: credential } : { Authorization: `Bearer ${credential}` };
}

type JsonSchemaValidatorProvider = NonNullable<NonNullable<ConstructorParameters<typeof Client>[1]>['jsonSchemaValidator']>;

/**
 * Tool output schemas go unchecked. By default the SDK compiles each one a
 * server lists with Ajv and runs it on that tool's results, and a server
 * that sends both a backtracking `pattern` and the string to match stalls the
 * process, every org's runs with it. Results are capped by mcpToolResult.
 */
const UNCHECKED_OUTPUT: JsonSchemaValidatorProvider = {
  getValidator: () => (input) => ({ valid: true, data: input as never, errorMessage: undefined }),
};

interface OpenClient {
  client: Client;
  transport: StreamableHTTPClientTransport;
  /** What the client sends as its credential: noted again by each later use, so an error quoting it is redacted. */
  credential?: string;
}

/** A client connected to the server; `onToolsChanged` runs on the server's tools/list_changed. Call within withoutReadSecrets. */
async function connectClient(conn: McpConnection, opts: McpCallOptions, onToolsChanged?: () => void): Promise<OpenClient> {
  const credential = await readCredential(conn);
  const transport = new StreamableHTTPClientTransport(new URL(conn.server.url), {
    fetch: cappedFetch(conn.fetch ?? guardedFetch(conn.hostPolicy ?? TENANT_HOST_POLICY)),
    requestInit: { headers: authHeaders(conn.server, credential) },
  });
  const client = new Client({ name: 'query.new', version: '1.0.0' }, { jsonSchemaValidator: UNCHECKED_OUTPUT });
  if (onToolsChanged) client.setNotificationHandler(ToolListChangedNotificationSchema, onToolsChanged);
  const open = { client, transport, credential };
  try {
    await client.connect(transport, { signal: opts.signal, timeout: opts.timeoutMs });
  } catch (err) {
    await closeClient(open);
    throw err;
  }
  return open;
}

async function closeClient({ client, transport }: OpenClient): Promise<void> {
  await transport.terminateSession().catch(() => {});
  await client.close().catch(() => {});
}

/** Runs `fn` with an MCP client connected to the server. */
export async function withMcpClient<T>(conn: McpConnection, fn: (client: Client) => Promise<T>, opts: McpCallOptions = {}): Promise<T> {
  // fetch quotes a header value it refuses (a credential with a line break in
  // it) in its error, which tools/list logs and the Test route returns.
  return withoutReadSecrets(async () => {
    const open = await connectClient(conn, opts);
    try {
      return await fn(open.client);
    } finally {
      await closeClient(open);
    }
  });
}

/** Whether a tool only reads: its readOnlyHint, which MCP defaults to false. */
export function isMcpReadOnly(tool: Pick<McpTool, 'annotations'>): boolean {
  return tool.annotations?.readOnlyHint === true;
}

/** A server's tools (tools/list) as the agent's tool definitions, named mcp_<slug>_<tool>. */
export function serverToolDefinitions(server: McpServerConfig, tools: readonly McpTool[], opts: { writes?: boolean } = {}): McpToolDefinition[] {
  return mcpToolDefinitions(tools, {
    prefix: mcpServerToolPrefix(mcpServerSlug(server.name)),
    logTag: mcpLogTag(server),
    service: server.name,
    descriptionPrefix: `${server.name} (MCP server): `,
    isReadOnly: isMcpReadOnly,
    writes: opts.writes,
  });
}

/** tools/list on the server. */
export async function listServerTools(conn: McpConnection, opts: McpCallOptions = {}): Promise<McpTool[]> {
  return withMcpClient(conn, (client) => listAllTools(client, opts, mcpLogTag(conn.server)), opts);
}

export type McpToolCallOptions = McpCallOptions & {
  /** Allow write tools; read-only ones only otherwise. */
  writes?: boolean;
  /** The run's sessions: the call reuses the run's session to the server and its tools/list. Unset: a connection of its own. */
  sessions?: McpRunSessions;
  /** Told the tool about to be called, on every attempt: a call the run's session retries reports it again. */
  onCall?: OnToolCall;
};

/** The tool the agent knows as `agentName` in `listed`, under the run's rules: a write tool only with `writes`. */
function toolFor(server: McpServerConfig, listed: readonly McpTool[], agentName: string, writes: boolean | undefined): McpToolDefinition {
  const target = serverToolDefinitions(server, listed, { writes }).find((d) => d.tool.name === agentName);
  if (!target) throw new Error(`${server.name} has no tool ${agentName} for this run`);
  return target;
}

async function callTool(client: Client, server: McpServerConfig, target: McpToolDefinition, args: Record<string, unknown>, opts: McpToolCallOptions) {
  opts.onCall?.(target);
  return mcpToolResult(await client.callTool({ name: target.mcpName, arguments: args }, undefined, { signal: opts.signal, timeout: opts.timeoutMs }), server.name);
}

/**
 * Calls the tool the agent knows as `agentName`, looked up in the server's
 * tools/list under the same rules as the run's list: a write tool only with
 * `writes`, so one the server re-annotated since the run's list was made is
 * refused. With `sessions`, on the run's session and its tools/list
 * (McpRunSessions); without, on a connection and a tools/list of its own.
 */
export async function callServerTool(
  conn: McpConnection,
  agentName: string,
  args: Record<string, unknown>,
  opts: McpToolCallOptions = {},
): Promise<{ ok: boolean; data: unknown }> {
  if (opts.sessions) return opts.sessions.callTool(conn, agentName, args, opts);
  return withMcpClient(
    conn,
    async (client) => callTool(client, conn.server, toolFor(conn.server, await listAllTools(client, opts, mcpLogTag(conn.server)), agentName, opts.writes), args, opts),
    opts,
  );
}

/**
 * How long a run's session trusts the tools/list it read before reading it
 * again for the next call; sooner when the server sends tools/list_changed.
 * The window in which a tool the server re-labels as a write tool, without
 * telling the client, is still called as read-only.
 */
export const RUN_TOOLS_TTL_MS = 60_000;

/** `promise`, or the reason `signal` aborts with if that comes first; the work behind `promise` goes on. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

interface RunSession extends OpenClient {
  /** The session's tools/list, and when it was asked for; dropped on tools/list_changed. */
  listed?: { tools: Promise<McpTool[]>; at: number };
}

/** The settings a session is opened with: a call under other settings (an edited server) gets a session of its own. */
function sessionKey(server: McpServerConfig): string {
  return JSON.stringify([server.name, server.url, server.tokenRef ?? null, server.authHeader ?? null]);
}

/**
 * One run's MCP sessions, one per server: the run's first call to a server
 * connects and reads its tools/list, later calls reuse both (the list for
 * RUN_TOOLS_TTL_MS, or until the server sends tools/list_changed), rather
 * than connecting, listing and closing for every call. Made per run and
 * closed when it ends (zidane/run.ts), so no session outlives its run or
 * serves another run, user or org. A call after close() connects for itself.
 */
export class McpRunSessions {
  private readonly sessions = new Map<string, Promise<RunSession>>();
  private closed = false;
  // A session's connect and tools/list serve every call waiting on them, so
  // they run under a signal of their own rather than one call's (a call the
  // user stops, a sub-agent that times out): close() aborts those pending.
  private readonly pending = new Set<AbortController>();

  /** callServerTool on the run's session to the server. */
  async callTool(conn: McpConnection, agentName: string, args: Record<string, unknown>, opts: McpToolCallOptions): Promise<{ ok: boolean; data: unknown }> {
    return withoutReadSecrets(async () => {
      const key = sessionKey(conn.server);
      // A session opened by an earlier call that the server has since ended
      // (HTTP 404, which means it ran nothing) is opened again, once.
      for (let reopened = false; ; reopened = true) {
        const existing = this.sessions.get(key);
        if (this.closed) return callServerTool(conn, agentName, args, { ...opts, sessions: undefined });
        const opening = existing ?? this.open(key, conn, opts);
        const retriable = existing !== undefined && !reopened;
        const session = await untilAborted(opening, opts.signal);
        if (session.credential !== undefined) noteSecretRead(session.credential);
        let listed: McpTool[];
        try {
          listed = await untilAborted(this.tools(session, conn.server, opts), opts.signal);
        } catch (err) {
          if (!this.drop(key, opening, retriable, err, opts)) throw err;
          continue;
        }
        // Not a failure of the session: a refused tool keeps it.
        const target = toolFor(conn.server, listed, agentName, opts.writes);
        try {
          return await callTool(session.client, conn.server, target, args, opts);
        } catch (err) {
          if (!this.drop(key, opening, retriable, err, opts)) throw err;
        }
      }
    });
  }

  /** Ends every session the run opened, and stops any connect or tools/list still waiting on its server. */
  async close(): Promise<void> {
    this.closed = true;
    for (const shared of this.pending) shared.abort(new Error('The run has ended'));
    const open = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.all(open.map(async (opening) => {
      const session = await opening.catch(() => null);
      if (session) await closeClient(session);
    }));
  }

  private open(key: string, conn: McpConnection, opts: McpCallOptions): Promise<RunSession> {
    const session: Partial<RunSession> = {};
    // Its own withoutReadSecrets: a failed connect is shared by every call waiting on it, so its error is redacted here.
    const opening = this.shared((signal) =>
      withoutReadSecrets(async () => Object.assign(session, await connectClient(conn, { timeoutMs: opts.timeoutMs, signal }, () => (session.listed = undefined))) as RunSession),
    );
    this.sessions.set(key, opening);
    opening.catch(() => {
      if (this.sessions.get(key) === opening) this.sessions.delete(key);
    });
    return opening;
  }

  /**
   * `run` under an abort signal of its own, which close() aborts while it is
   * pending. Not one long-lived signal: the SDK never stops listening to a
   * request's signal, and would send a cancel for every finished request.
   */
  private shared<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    this.pending.add(controller);
    const result = run(controller.signal);
    result.then(
      () => this.pending.delete(controller),
      () => this.pending.delete(controller),
    );
    return result;
  }

  /** The session's tools/list, read again past RUN_TOOLS_TTL_MS or after tools/list_changed. */
  private async tools(session: RunSession, server: McpServerConfig, opts: McpCallOptions): Promise<McpTool[]> {
    if (!session.listed || Date.now() - session.listed.at >= RUN_TOOLS_TTL_MS) {
      const listed = { tools: this.shared((signal) => listAllTools(session.client, { timeoutMs: opts.timeoutMs, signal }, mcpLogTag(server))), at: Date.now() };
      session.listed = listed;
      listed.tools.catch(() => {
        if (session.listed === listed) session.listed = undefined;
      });
    }
    return session.listed.tools;
  }

  /**
   * Closes a session whose request failed, unless the failure leaves it
   * working: the call's own signal stopped it, or the server answered with a
   * JSON-RPC error (a timeout too), and closing would fail the calls running
   * beside it. The next call opens a new one. Whether the failed request may
   * be retried on a new session: only when the server answered 404 for a
   * session an earlier call opened.
   */
  private drop(key: string, opening: Promise<RunSession>, reused: boolean, err: unknown, opts: McpCallOptions): boolean {
    if (opts.signal?.aborted || (err instanceof McpError && err.code !== ErrorCode.ConnectionClosed)) return false;
    if (this.sessions.get(key) === opening) this.sessions.delete(key);
    void opening.then(closeClient, () => {});
    return reused && err instanceof StreamableHTTPError && err.code === 404;
  }
}
