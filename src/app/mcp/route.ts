import { listRunConnections, type RunConnection } from '@/lib/warehouse/run-connections';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { authenticateMcpRequest } from '@/lib/mcp-server/auth';
import { buildMcpServer } from '@/lib/mcp-server/server';
import { getRequestAppUrlFrom } from '@/lib/request-url';
import { clientInfoFrom } from '@/lib/mcp-server/client-info';
import { getBranding } from '@/lib/org-config/get-branding';
import { runWithOrg } from '@/lib/db/org-context';
import type { ResolvedToken } from '@/lib/mcp-server/tokens';

// Node runtime: the analysis engine reaches Postgres and Snowflake through
// node-only drivers, so this can never run on the edge.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Long enough to hold a full analysis open. Must stay above
// MCP_ANALYSIS_TIMEOUT_MS, or the request dies before run_analysis can return
// the deep link that makes a timeout recoverable.
export const maxDuration = 900;

/**
 * Remote MCP server over Streamable HTTP (RFC §5).
 *
 * Stateless (`sessionIdGenerator: undefined`): every request builds its own
 * server and transport and throws them away afterwards. No sticky sessions, so
 * instances scale horizontally without coordination — and no cross-request
 * state that could carry one user's identity into another's call. Continuity
 * across calls is carried by our own `session_id` tool argument, not by an MCP
 * session.
 */
async function handle(request: Request): Promise<Response> {
  // Before the caller is authenticated no org is known, so the 401 challenge
  // names the product generically (DEFAULT_BRANDING), never the deployment org's branding.
  const authResult = await authenticateMcpRequest(request);
  if (!authResult.ok) return authResult.response;

  // Every tool acts in the token's org (DB_RLS, src/lib/db/org-context.ts),
  // and its results carry that org's branding.
  const { orgId } = authResult.auth;
  return runWithOrg(orgId, async () => serve(request, authResult.auth, (await getBranding(orgId)).productName, await connectionsForCopy(orgId)));
}

/** The org's connections for the server's copy; none (the Snowflake wording) when its config can't be read. */
async function connectionsForCopy(orgId: string): Promise<RunConnection[]> {
  try {
    return await listRunConnections(orgId);
  } catch {
    return [];
  }
}

async function serve(request: Request, auth: ResolvedToken, productName: string, connections: RunConnection[]): Promise<Response> {
  // Deep links in tool results must point at the host this call arrived on,
  // not at whatever APP_URL defaults to — a preview's analysis lives in the
  // preview's database, so a production link would 404.
  const server = buildMcpServer(
    auth,
    getRequestAppUrlFrom(request),
    clientInfoFrom(request),
    productName,
    connections,
  );
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    // JSON responses rather than an SSE stream: the server sends nothing
    // between request and result, so a stream would only add framing.
    //
    // The cost is that we cannot send progress notifications, and progress is
    // what resets a client's idle timer — Claude Code aborts an HTTP call that
    // goes quiet for five minutes. MCP_ANALYSIS_TIMEOUT_MS is set under that
    // window so we answer with a deep link first. Flipping this to SSE is the
    // prerequisite for holding a call open longer than the idle window.
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (err) {
    console.error('[mcp] Request handling failed:', err);
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal server error' },
        id: null,
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  } finally {
    // Per-request teardown. Without this, each call leaks a server and its
    // transport for the lifetime of the process.
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

export async function POST(request: Request): Promise<Response> {
  return handle(request);
}

/**
 * GET opens the server-initiated notification stream. We have nothing to push
 * in v1, but the transport answers correctly (405 in stateless mode) and
 * clients probe it during discovery, so it is wired up rather than absent.
 */
export async function GET(request: Request): Promise<Response> {
  return handle(request);
}

/** Session teardown. A no-op in stateless mode; answered for spec compliance. */
export async function DELETE(request: Request): Promise<Response> {
  return handle(request);
}
