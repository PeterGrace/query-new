import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ResolvedToken } from './tokens';
import { recordInvocation, settleInvocation } from './audit';
import { admitMcpCall } from './rate-limit';
import { runAnalysisDescription, runAnalysis } from './tools/run-analysis';
import { GET_ANALYSIS_RESULT_DESCRIPTION, getAnalysisResult } from './tools/get-analysis-result';
import { ClientInfo } from './client-info';
import { DEFAULT_BRANDING } from '@/lib/org-config/branding';
import type { RunConnection } from '@/lib/warehouse/run-connections';
import { connectedTo } from './connected-to';
import { PAPER_TOOLS_INSTRUCTIONS, registerPaperTools } from './tools/papers';

export const SERVER_VERSION = '1.0.0';

/**
 * Server-level instructions, surfaced to the client at initialize. Keeps the
 * "when to reach for this" framing in one place instead of repeating it in
 * every tool description as we add tools.
 */
export function serverInstructions(connections: readonly Pick<RunConnection, 'label' | 'dialect'>[] = []): string {
  return `query.new is the company's analytics agent, connected to ${connectedTo(connections)}.

Reach for it for any question about company data — revenue, growth, product usage, customers, experiments. Ask in plain English; it writes and runs the SQL itself. Analyses take a few minutes and return a written answer plus a link to the full interactive report.

An analysis that is still running when the call returns is not lost: it keeps a Session ID, and \`get_analysis_result\` fetches its answer once it lands. Re-running \`run_analysis\` to check on one costs warehouse time for an answer you already have.

${PAPER_TOOLS_INSTRUCTIONS}`;
}


/**
 * Builds a fresh `McpServer` bound to one authenticated user.
 *
 * A server is constructed per request and torn down after it, which is what
 * makes the stateless transport safe: there is no cross-request state that
 * could leak one user's identity into another's tool call. The user id is
 * captured in the closure here and never appears in a tool schema (RFC §6).
 *
 * `baseUrl` is the host the request arrived on, threaded in for the same reason
 * as `auth`: it comes from the request rather than from ambient state.
 */
export function buildMcpServer(
  auth: ResolvedToken,
  baseUrl: string,
  // Recorded on every audit row: for a leaked token, the address is the only
  // field that distinguishes the owner's calls from an attacker's.
  client: ClientInfo = { ip: null, userAgent: null },
  // The org's product name (getBranding()), shown by clients as the server's name.
  serverName: string = DEFAULT_BRANDING.productName,
  // The org's connections (listRunConnections), named in the server's and run_analysis's copy.
  connections: readonly Pick<RunConnection, 'label' | 'dialect'>[] = [],
): McpServer {
  const server = new McpServer(
    { name: serverName, version: SERVER_VERSION },
    { capabilities: { tools: {} }, instructions: serverInstructions(connections) },
  );

  server.registerTool(
    'run_analysis',
    {
      title: 'Run a data analysis',
      description: runAnalysisDescription(connections),
      inputSchema: {
        query: z
          .string()
          .min(1, 'query cannot be empty')
          .max(4000)
          .describe(
            "The analytical question in plain English, as the user asked it — e.g. 'What was MRR this month and how has it moved over the last 6 months?'. Do not write SQL. Do not split a question into sub-questions.",
          ),
        session_id: z
          .string()
          .uuid()
          .optional()
          .describe(
            'Continue a previous analysis. Pass the Session ID printed at the end of an earlier run_analysis result to ask a follow-up with the prior context. Omit it to start a fresh analysis.',
          ),
        greenfield: z
          .boolean()
          .optional()
          .describe(
            "Answer this question on its own, without the user's saved memory from earlier analyses. Use for independent, repeatable runs, e.g. evaluating a skill. Starts a new session; cannot be combined with session_id.",
          ),
      },
      annotations: {
        // Warehouse reads do not make the agent read-only: a run can mutate
        // application state through its tools. Clients must not skip approval.
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ query, session_id, greenfield }) => {
      const startedAt = Date.now();

      // Check both limits and reserve the slot in one atomic step. The
      // reservation exists before the analysis runs, so the next call sees it —
      // check-then-act let a simultaneous burst pass every limit at once.
      let admission;
      try {
        admission = await admitMcpCall({
          userId: auth.userId,
          tokenId: auth.tokenId,
          orgId: auth.orgId,
          toolName: 'run_analysis',
          client,
        });
      } catch (err) {
        // Fail closed. The per-minute limit *is* a count of these rows, so
        // carrying on when the write fails would silently remove the limit.
        console.error('[mcp] Could not reserve a slot for run_analysis:', err);
        return {
          content: [
            {
              type: 'text',
              text: 'Could not start the analysis: the service could not record the request. Try again shortly.',
            },
          ],
          isError: true,
        };
      }

      if (!admission.allowed) {
        const message = admission.verdict.message!;
        await recordInvocation({
          userId: auth.userId,
          tokenId: auth.tokenId,
          orgId: auth.orgId,
          toolName: 'run_analysis',
          ip: client.ip,
          userAgent: client.userAgent,
          outcome: 'rate_limited',
          errorMessage: message,
          durationMs: Date.now() - startedAt,
        });
        return { content: [{ type: 'text', text: message }], isError: true };
      }

      const auditId = admission.auditId;

      try {
        const result = await runAnalysis({ query, session_id, greenfield }, auth, baseUrl, auditId);

        await settleInvocation(auditId, auth.orgId, {
          // A timeout is neither success nor error: the analysis is still
          // running and the caller got a link. Reading isError alone recorded
          // these as successes, leaving the 'timeout' outcome unwritable.
          outcome: result.timedOut ? 'timeout' : result.isError ? 'error' : 'success',
          errorMessage: result.isError ? result.text : null,
          durationMs: Date.now() - startedAt,
          sessionId: result.sessionId,
          runId: result.runId,
        });

        return {
          content: [{ type: 'text', text: result.text }],
          isError: result.isError,
          // Echoed so a follow-up call can continue this conversation.
          ...(result.sessionId ? { _meta: { session_id: result.sessionId } } : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error('[mcp] run_analysis failed:', err);

        await settleInvocation(auditId, auth.orgId, {
          outcome: 'error',
          errorMessage: message,
          durationMs: Date.now() - startedAt,
        });

        // Error text is a prompt: say what went wrong and what to try next, so
        // Claude can self-correct or explain it to the user (RFC §6).
        return {
          content: [{ type: 'text', text: `Analysis failed: ${message}. Try rephrasing the question, or check query.new directly if this keeps happening.` }],
          isError: true,
        };
      }
    },
  );

  server.registerTool(
    'get_analysis_result',
    {
      title: 'Fetch an analysis result',
      description: GET_ANALYSIS_RESULT_DESCRIPTION,
      inputSchema: {
        session_id: z
          .string()
          .uuid()
          .describe(
            'The Session ID printed at the end of an earlier run_analysis result. Returns that analysis\'s current status and answer without re-running it.',
          ),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        // Unlike run_analysis, repeating this call changes nothing: it is a
        // read of stored state, which is what makes it safe to poll.
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ session_id }) => {
      const startedAt = Date.now();

      // Admitted through the same door as run_analysis so the per-minute limit
      // and the audit row still apply — but it does not consume, and is not
      // blocked by, the concurrency cap. See admitMcpCall: a read is exempt
      // precisely because "three analyses in flight" is when a caller most
      // needs to fetch one of them.
      let admission;
      try {
        admission = await admitMcpCall({
          userId: auth.userId,
          tokenId: auth.tokenId,
          orgId: auth.orgId,
          toolName: 'get_analysis_result',
          client,
        });
      } catch (err) {
        console.error('[mcp] Could not reserve a slot for get_analysis_result:', err);
        return {
          content: [
            {
              type: 'text',
              text: 'Could not fetch the analysis: the service could not record the request. Try again shortly.',
            },
          ],
          isError: true,
        };
      }

      if (!admission.allowed) {
        const message = admission.verdict.message!;
        await recordInvocation({
          userId: auth.userId,
          tokenId: auth.tokenId,
          orgId: auth.orgId,
          toolName: 'get_analysis_result',
          ip: client.ip,
          userAgent: client.userAgent,
          outcome: 'rate_limited',
          errorMessage: message,
          durationMs: Date.now() - startedAt,
        });
        return { content: [{ type: 'text', text: message }], isError: true };
      }

      const auditId = admission.auditId;

      try {
        const result = await getAnalysisResult({ session_id }, auth, baseUrl);

        await settleInvocation(auditId, auth.orgId, {
          outcome: result.isError ? 'error' : 'success',
          errorMessage: result.isError ? result.text : null,
          durationMs: Date.now() - startedAt,
          sessionId: result.sessionId,
          runId: result.runId,
        });

        return {
          content: [{ type: 'text', text: result.text }],
          isError: result.isError,
          ...(result.sessionId ? { _meta: { session_id: result.sessionId } } : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error('[mcp] get_analysis_result failed:', err);

        await settleInvocation(auditId, auth.orgId, {
          outcome: 'error',
          errorMessage: message,
          durationMs: Date.now() - startedAt,
        });

        return {
          content: [{ type: 'text', text: `Could not fetch the analysis: ${message}. The report is still readable on query.new.` }],
          isError: true,
        };
      }
    },
  );

  registerPaperTools(server, auth, baseUrl, client);

  return server;
}
