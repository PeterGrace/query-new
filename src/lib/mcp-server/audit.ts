import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { mcpAuditLog, SINGLE_ORG_ID } from '@/lib/db/schema';

/**
 * `auth_failed` rows are the ones with no user: a credential that looked like
 * ours but did not resolve. They are what makes a leaked-token incident
 * visible — repeated failures from one address, or a revoked token still being
 * presented — and everything else here is a call that already authenticated.
 */
export type AuditOutcome =
  | 'in_progress'
  | 'success'
  | 'error'
  | 'rate_limited'
  | 'timeout'
  | 'auth_failed';

export interface AuditEntry {
  /** Null for an auth failure — there is no resolved user in that case. */
  userId: string | null;
  /**
   * Null when the presented credential matched no token row. Set even for a
   * *revoked* token, so "this token kept being used after I revoked it" is
   * answerable.
   */
  tokenId: string | null;
  /**
   * The token's org. Null only for an auth failure on a credential that matched
   * no token: it names no org, so the row lands in the default one.
   */
  orgId: string | null;
  toolName: string;
  outcome: AuditOutcome;
  errorMessage?: string | null;
  durationMs?: number | null;
  sessionId?: string | null;
  runId?: string | null;
  /** Caller attribution; see client-info.ts for which header is trustworthy. */
  ip?: string | null;
  userAgent?: string | null;
}

/** Truncated so a stack-trace-shaped error can't bloat the table. */
const MAX_ERROR_CHARS = 500;

/**
 * Attach the run this invocation started.
 *
 * Called as soon as the run row exists, not at settle time, because the
 * concurrency cap counts `in_progress` reservations *and* in-flight runs:
 * linking them is what stops one call being counted as two for the minutes it
 * is executing. See admitMcpCall in rate-limit.ts.
 */
export async function linkInvocationRun(auditId: string, orgId: string, runId: string): Promise<void> {
  try {
    await db.update(mcpAuditLog).set({ runId }).where(and(eq(mcpAuditLog.id, auditId), eq(mcpAuditLog.orgId, orgId)));
  } catch (err) {
    console.error('[mcp-audit] Failed to link run to invocation:', err);
  }
}

/**
 * Write the final outcome onto a reserved row.
 *
 * Errors are swallowed: the analysis already happened, and losing its outcome
 * must not turn a completed call into a failed one. A row left `in_progress`
 * by a crash is aged out by the admission query rather than counted forever.
 */
export async function settleInvocation(
  auditId: string,
  orgId: string,
  settlement: {
    outcome: AuditOutcome;
    errorMessage?: string | null;
    durationMs?: number | null;
    sessionId?: string | null;
    runId?: string | null;
  },
): Promise<void> {
  try {
    await db
      .update(mcpAuditLog)
      .set({
        outcome: settlement.outcome,
        errorMessage: settlement.errorMessage?.slice(0, MAX_ERROR_CHARS) ?? null,
        durationMs: settlement.durationMs ?? null,
        ...(settlement.sessionId ? { sessionId: settlement.sessionId } : {}),
        ...(settlement.runId ? { runId: settlement.runId } : {}),
      })
      .where(and(eq(mcpAuditLog.id, auditId), eq(mcpAuditLog.orgId, orgId)));
  } catch (err) {
    console.error('[mcp-audit] Failed to settle invocation:', err);
  }
}

/**
 * Records one MCP tool invocation (RFC §8).
 *
 * Awaited rather than fired-and-forgotten because the rate limiter counts
 * these rows: a call that hasn't been written yet is a call that doesn't count
 * against the window. Never throws — losing an audit row must not turn a
 * successful analysis into a failed tool call.
 */
export async function recordInvocation(entry: AuditEntry): Promise<void> {
  try {
    await db.insert(mcpAuditLog).values({
      orgId: entry.orgId ?? SINGLE_ORG_ID,
      userId: entry.userId,
      tokenId: entry.tokenId,
      toolName: entry.toolName,
      outcome: entry.outcome,
      errorMessage: entry.errorMessage?.slice(0, MAX_ERROR_CHARS) ?? null,
      durationMs: entry.durationMs ?? null,
      sessionId: entry.sessionId ?? null,
      runId: entry.runId ?? null,
      ip: entry.ip ?? null,
      userAgent: entry.userAgent ?? null,
    });
  } catch (err) {
    console.error('[mcp-audit] Failed to record invocation:', err);
  }
}
