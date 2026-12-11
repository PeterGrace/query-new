import { and, eq, gte, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { runCrossOrg } from '@/lib/db/org-context';
import { mcpAuditLog, runs } from '@/lib/db/schema';
import { ClientInfo } from './client-info';
import { positiveIntEnv } from './env';

/** Tool calls allowed per user in one org inside the trailing window. */
const CALLS_PER_WINDOW = positiveIntEnv('MCP_RATE_LIMIT_PER_MINUTE', 20);
const WINDOW_MS = 60_000;

/**
 * Analyses are expensive and long. Capping concurrency per user stops one
 * Claude conversation from queueing a dozen agent runs at once — the run
 * queue would serialise them anyway, but each would hold an HTTP request open
 * until it timed out.
 */
const MAX_CONCURRENT_ANALYSES = positiveIntEnv('MCP_MAX_CONCURRENT_ANALYSES', 3);

/**
 * How long a reservation that never got a run attached still counts.
 *
 * The gap between reserving and inserting the run is milliseconds, so anything
 * older than this is the residue of a process that died in between. Bounding it
 * keeps one crash from permanently consuming a concurrency slot.
 */
const RESERVATION_GRACE_MS = 60_000;

/**
 * Oldest a run may be and still count as in flight.
 *
 * Belt-and-braces against a lockout. The reaper (run-cleanup.ts) fails runs
 * stuck in 'running' past two hours and strands in 'pending'/'queued' past ten
 * minutes, but it only runs while some process is alive to run it. If it stops
 * — or fails — a handful of stranded rows would otherwise count against this
 * cap forever, and the user would be told "you already have 3 analyses running"
 * with no way to clear it. No genuine analysis outlives the reaper's own limit,
 * so anything older is stranded by definition and is not counted here.
 */
const RUN_LIFETIME_CEILING_MS = 60 * 60 * 1000;

/**
 * Tools exempt from the concurrency cap: the ones that only read.
 *
 * The cap exists to stop one conversation queueing a dozen agent runs, so a
 * cheap read must be exempt in both directions — it may not consume a slot, and
 * it may not be refused because the slots are full. "You already have 3
 * analyses running" is precisely the moment a caller needs to fetch one of
 * them, and blocking the fetch would leave the timeout path with no exit. Reads
 * still count against the per-minute window, which is what bounds polling.
 *
 * Deliberately an *exemption* list rather than a list of the tools that do
 * count. Both express today's behaviour identically, but only this direction
 * fails closed: a tool added later and not mentioned here is capped, instead of
 * silently escaping the cap because nobody remembered to register it.
 */
//
// The paper tools start no agent run either: each is a few database reads and
// writes inside its call, and create_paper and edit_paper's block SQL is never
// executed by them (it runs when someone refreshes the block). list_connections
// reads the org's stored config and runs no query.
const READ_ONLY_TOOLS = ['get_analysis_result', 'list_papers', 'read_paper', 'create_paper', 'edit_paper', 'list_connections'];

/**
 * Whether a tool's calls are held to the concurrency cap. Exported so the
 * fail-closed default has a test of its own — the risk being guarded against
 * is a tool added later that nobody thinks about.
 */
export function enforcesConcurrency(toolName: string): boolean {
  return !READ_ONLY_TOOLS.includes(toolName);
}

export interface RateLimitVerdict {
  allowed: boolean;
  /** Short, actionable text — it is surfaced to Claude, so it reads as a prompt. */
  message?: string;
  retryAfterSeconds?: number;
}

/**
 * Decides admission from two counts. Pure, so the arithmetic is testable
 * without a database.
 */
export function verdictFor(counts: {
  callsInWindow: number;
  inFlight: number;
  /** False for a read-only tool, which neither holds nor waits on a slot. */
  enforceConcurrency?: boolean;
}): RateLimitVerdict {
  if (counts.callsInWindow >= CALLS_PER_WINDOW) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil(WINDOW_MS / 1000),
      message: `Rate limit reached (${CALLS_PER_WINDOW} calls/minute). Wait a minute before running another analysis.`,
    };
  }

  if (counts.enforceConcurrency !== false && counts.inFlight >= MAX_CONCURRENT_ANALYSES) {
    return {
      allowed: false,
      message: `You already have ${counts.inFlight} analyses running. Wait for one to finish before starting another.`,
    };
  }

  return { allowed: true };
}

export type Admission =
  | { allowed: true; auditId: string }
  | { allowed: false; verdict: RateLimitVerdict };

/**
 * Check both limits and reserve a slot, atomically.
 *
 * Previously each limit was check-then-act, and neither bound the burst it
 * existed for. The per-minute limit counts audit rows, but a successful call's
 * row was written only *after* its minutes-long analysis returned; the
 * concurrency cap counts `runs`, which the request inserts only after passing
 * its own check. Two simultaneous calls on one token therefore both counted
 * zero and both passed — and so would twenty.
 *
 * Two things fix that. The reservation row is written *before* the analysis
 * runs, so a call in flight is visible to the next one. And the counting and
 * the insert happen inside one transaction holding a per-user advisory lock,
 * so concurrent admissions serialise instead of racing on the same snapshot —
 * counting under MVCC alone would still let two transactions both see room.
 *
 * Throws if the reservation cannot be written. That is deliberate: swallowing
 * the error is what would silently disable the per-minute limit, since the
 * limit is a count of rows that failed to exist.
 */
export async function admitMcpCall(params: {
  userId: string;
  tokenId: string;
  /** The token's org: the reservation is recorded in it. The concurrency cap is per user, across orgs. */
  orgId: string;
  toolName: string;
  client?: ClientInfo;
}): Promise<Admission> {
  const windowCutoff = new Date(Date.now() - WINDOW_MS);
  const reservationCutoff = new Date(Date.now() - RESERVATION_GRACE_MS);
  const runCutoff = new Date(Date.now() - RUN_LIFETIME_CEILING_MS);
  const enforceConcurrency = enforcesConcurrency(params.toolName);

  return db.transaction(async (tx) => {
    // Serialise admissions for this user. The lock is released when the
    // transaction ends, and it is only ever held across these counts and one
    // insert — never across an analysis.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${params.userId}))`);

    const [{ count: callsInWindow }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(mcpAuditLog)
      .where(
        and(
          eq(mcpAuditLog.userId, params.userId),
          eq(mcpAuditLog.orgId, params.orgId),
          gte(mcpAuditLog.createdAt, windowCutoff),
        ),
      );

    // Runs already in flight for this user, from any surface — the cap protects
    // the agent backend, not just the MCP door. Bounded by age so stranded rows
    // cannot lock the user out if the reaper is not keeping up.
    // org-scope: the cap protects the agent backend, so it counts the user's runs in every org.
    const [{ count: liveRuns }] = await runCrossOrg('per-user run cap', () => tx
      .select({ count: sql<number>`count(*)::int` })
      .from(runs)
      .where(
        and(
          eq(runs.userId, params.userId),
          inArray(runs.status, ['pending', 'queued', 'running']),
          gte(runs.createdAt, runCutoff),
        ),
      ));

    // Plus calls admitted but not yet holding a run. Rows whose run_id is set
    // are already counted above, so excluding them is what keeps one call from
    // counting twice for its whole duration. Read-only tools are excluded: a
    // read reserves a row too, and without this its millisecond-long
    // reservation — or the full grace period, if the process dies mid-read —
    // would count as an analysis in flight.
    // org-scope: part of the same per-user cap, in every org.
    const [{ count: pendingReservations }] = await runCrossOrg('per-user run cap', () => tx
      .select({ count: sql<number>`count(*)::int` })
      .from(mcpAuditLog)
      .where(
        and(
          eq(mcpAuditLog.userId, params.userId),
          eq(mcpAuditLog.outcome, 'in_progress'),
          isNull(mcpAuditLog.runId),
          notInArray(mcpAuditLog.toolName, READ_ONLY_TOOLS),
          gte(mcpAuditLog.createdAt, reservationCutoff),
        ),
      ));

    const verdict = verdictFor({
      callsInWindow,
      inFlight: liveRuns + pendingReservations,
      enforceConcurrency,
    });

    if (!verdict.allowed) return { allowed: false, verdict };

    const [reserved] = await tx
      .insert(mcpAuditLog)
      .values({
        orgId: params.orgId,
        userId: params.userId,
        tokenId: params.tokenId,
        toolName: params.toolName,
        outcome: 'in_progress',
        ip: params.client?.ip ?? null,
        userAgent: params.client?.userAgent ?? null,
      })
      .returning({ id: mcpAuditLog.id });

    return { allowed: true, auditId: reserved.id };
  });
}
