/**
 * The automatic certification loop. One Certify click starts a review; when
 * it requests changes the dashboard agent applies them in a fix run and the
 * dashboard is reviewed again, up to MAX_FIX_ROUNDS fix rounds, before the
 * result is handed back to the owner. The owner still confirms "Certify and
 * publish" on a pass; the loop never certifies.
 *
 * Every step is an ordinary run in the dashboard's session, so it streams into
 * the chat sidebar and is serialized with the owner's own messages. A step
 * starts the next one when it completes (continueCertificationLoop, called from
 * the end of the run). The loop's state lives on the review rows: every review
 * from one click shares a loop_id, round n follows the n-th fix run, a review's
 * fix_run_id is the fix run that followed it, and loop_stop_reason says why the
 * loop handed back.
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { db } from '@/lib/db';
import {
  dashboardCertificationReviews,
  messages as messagesTable,
  profiles,
  runs,
  sessionMembers,
  sessions,
} from '@/lib/db/schema';
import { admitRun, checkOrgRunLimits, isRunRefusal, notifyQueueChanged, type RunRefusal } from '@/lib/agent/run-admission';
import { resolveRunSurface } from '@/lib/agent/run-surface';
import { resolveRunClient } from '@/lib/warehouse/adapters/snowflake';
import type { MessageMetadata } from '@/types';
import { computeCertificationContentHash } from './certification';
import type {
  CertificationFinding,
  CertificationLoopStopReason,
  CertificationReviewStatus,
  CertificationWidgetReview,
} from './certification-types';
import { CERTIFICATION_REVIEW_MESSAGE, MAX_FIX_ROUNDS } from './certification-types';

export { MAX_FIX_ROUNDS };

// ── Deciding the next step (pure) ────────────────────────────

interface ReviewOutcome {
  status: CertificationReviewStatus;
  round: number;
  widgets: CertificationWidgetReview[];
  dashboardFindings: CertificationFinding[];
}

export type LoopDecision = { kind: 'fix' } | { kind: 'stop'; reason: CertificationLoopStopReason };

/** What's still wrong, comparable across reviews: failing widgets and their criteria. */
export function failureSignature(review: Pick<ReviewOutcome, 'widgets' | 'dashboardFindings'>): string {
  const widgets = review.widgets
    .filter((w) => w.verdict !== 'pass')
    .map((w) => `${w.widget_id}:${w.verdict}:${[...new Set(w.findings.map((f) => f.criterion))].sort().join(',')}`)
    .sort();
  const dashboard = [...new Set(review.dashboardFindings.map((f) => f.criterion))].sort();
  return JSON.stringify({ widgets, dashboard });
}

/**
 * Widgets a fix run can work on: failures. Questions need the owner's answer
 * and a dashboard title can only be changed by the owner, so neither is
 * attempted automatically.
 */
export function fixableWidgets(widgets: CertificationWidgetReview[]): CertificationWidgetReview[] {
  return widgets.filter((w) => w.verdict === 'fail');
}

export function decideAfterReview(review: ReviewOutcome, previous: ReviewOutcome | null): LoopDecision {
  if (review.status === 'passed') return { kind: 'stop', reason: 'passed' };
  if (review.status !== 'changes_requested') return { kind: 'stop', reason: 'incomplete' };
  if (fixableWidgets(review.widgets).length === 0) return { kind: 'stop', reason: 'needs_owner' };
  if (review.round >= MAX_FIX_ROUNDS) return { kind: 'stop', reason: 'max_rounds' };
  // The last fix round changed nothing the review cares about.
  if (previous && failureSignature(previous) === failureSignature(review)) return { kind: 'stop', reason: 'no_progress' };
  return { kind: 'fix' };
}

/** The fix run's instruction, built from the review it fixes. */
export function buildFixMessage(
  review: Pick<ReviewOutcome, 'widgets' | 'dashboardFindings'>,
  fixRound: number,
): string {
  const fixable = fixableWidgets(review.widgets);
  const forOwner = review.widgets.filter((w) => w.verdict === 'question');

  const widgetBlocks = fixable.map((w) => {
    const lines = [`### "${w.title}" (widget_id ${w.widget_id})`];
    for (const f of w.findings) lines.push(`- [${f.criterion}] ${f.message}`);
    for (const note of w.server_notes ?? []) lines.push(`- [automatic check] ${note}`);
    if (w.proposal && !w.proposal.optional) {
      lines.push(
        `Fix: apply the reviewer's tested SQL with \`apply_certification_proposal\` (widget_id "${w.widget_id}").` +
          (w.proposal.changes_numbers ? ' It changes the chart\'s numbers; that is expected — the mart definition wins.' : ''),
      );
    } else {
      lines.push('Fix: no proposal — make the smallest change that resolves the findings above, following the CERTIFICATION rules.');
    }
    return lines.join('\n');
  });

  const ownerLines = [
    ...forOwner.map((w) => `- "${w.title}": ${[...w.questions, ...w.findings.map((f) => f.message)].join(' / ') || 'needs the owner\'s answer'}`),
    ...review.dashboardFindings.map((f) => `- Dashboard ${f.criterion}: ${f.message}`),
  ];

  return [
    `Certification fix (round ${fixRound} of ${MAX_FIX_ROUNDS}). The certification review asked for the changes below. Resolve them, then run validate_dashboard_widgets. The review runs again automatically when you finish, so don't ask the owner to click Certify.`,
    '',
    '## Widgets to fix',
    ...widgetBlocks,
    '',
    'Change only these widgets. Every other widget has passed review, and editing it would send it back for review.',
    ...(ownerLines.length > 0
      ? ['', '## Leave for the owner (do not change)', ...ownerLines]
      : []),
  ].join('\n');
}

// ── Starting a loop run ──────────────────────────────────────

export interface CertificationLoopMarker {
  loop_id: string;
  round: number;
  kind: 'review' | 'fix';
}

interface StartArgs {
  sessionId: string;
  /** The session's org: the dashboard's (filtered by the request's) on Certify, the finished step's run's in the loop. */
  orgId: string;
  dashboardId: string;
  userId: string;
  /** The admin who started the loop while impersonating userId: on each of its runs, for their audit events. */
  actingUserId?: string | null;
  senderEmail?: string;
  message: string;
  metadata: MessageMetadata;
  kind: 'review' | 'fix';
  /** Runs after the run row exists and before it can start (the run looks its review up). */
  beforeStart: (runId: string) => Promise<void>;
}

/**
 * Save the step's message, create its run, and start it (or queue it behind
 * the session's current run). The same path as POST /api/chat, so the step
 * streams into the sidebar like any other turn. An org limit refuses it before
 * anything is written.
 */
export async function startCertificationRun(args: StartArgs): Promise<{ runId: string; queued: boolean } | RunRefusal> {
  // On whose behalf: the session's owner, as when a queued run starts (zidane/run.ts).
  // Checked before the message is saved, so a wrong session leaves nothing behind.
  const [session] = await db
    .select({ userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.id, args.sessionId), eq(sessions.orgId, args.orgId)));
  if (!session) throw new Error(`Session ${args.sessionId} not found for a certification run`);

  const refusal = await checkOrgRunLimits(args.orgId);
  if (refusal) return refusal;

  const [savedMsg] = await db
    .insert(messagesTable)
    .values({
      sessionId: args.sessionId,
      role: 'user',
      content: args.message,
      metadata: args.metadata,
      createdByUserId: args.userId,
    })
    .returning({ id: messagesTable.id });
  const admittedStatus = await admitRun(args.sessionId, args.orgId);
  const queued = admittedStatus === 'queued';
  const isCertificationReview = args.kind === 'review';
  const isCertificationFix = args.kind === 'fix';

  const [run] = await db
    .insert(runs)
    .values({
      orgId: args.orgId,
      sessionId: args.sessionId,
      userId: args.userId,
      actingUserId: args.actingUserId ?? null,
      messageId: savedMsg.id,
      status: admittedStatus,
      surface: resolveRunSurface('web', { dashboardId: args.dashboardId, isCertificationReview, isCertificationFix }),
      dashboardId: args.dashboardId,
    })
    .returning({ id: runs.id });

  await args.beforeStart(run.id);

  if (queued) {
    await notifyQueueChanged(args.sessionId);
  } else {
    const snowflakeConn = await resolveRunClient({ purpose: 'agent-run', orgId: args.orgId, requesterId: args.userId, ownerId: session.userId });
    const members = await db
      .select({ email: profiles.email, role: sessionMembers.role })
      .from(sessionMembers)
      .innerJoin(profiles, eq(sessionMembers.userId, profiles.id))
      .where(eq(sessionMembers.sessionId, args.sessionId));

    const { executeRun } = await import('@/lib/agent/run-manager');
    void executeRun({
      runId: run.id,
      sessionId: args.sessionId,
      userId: args.userId,
      message: args.message,
      history: [],
      snowflakeConn,
      senderEmail: args.senderEmail,
      sessionParticipants: members.map((m) => ({ email: m.email ?? '', role: m.role })),
      dashboardId: args.dashboardId,
      isCertificationReview: isCertificationReview || undefined,
      isCertificationFix: isCertificationFix || undefined,
    }).catch((err) => {
      console.error(`[certification-loop] Unhandled error in ${args.kind} run ${run.id}:`, err);
    });
  }

  return { runId: run.id, queued };
}

/** Start a review: round 0 of a new loop (Certify) or the next round of one. */
export async function startCertificationReview(args: {
  sessionId: string;
  orgId: string;
  dashboardId: string;
  userId: string;
  actingUserId?: string | null;
  senderEmail?: string;
  loopId?: string;
  round?: number;
}): Promise<{ runId: string; reviewId: string; queued: boolean } | RunRefusal> {
  const loopId = args.loopId ?? randomUUID();
  const round = args.round ?? 0;
  // Provisional: the run re-pins it when it starts (see zidane/run.ts).
  const contentHash = (await computeCertificationContentHash(args.dashboardId, args.orgId)) ?? '';
  let reviewId = '';
  const started = await startCertificationRun({
    sessionId: args.sessionId,
    orgId: args.orgId,
    dashboardId: args.dashboardId,
    userId: args.userId,
    actingUserId: args.actingUserId,
    senderEmail: args.senderEmail,
    message: round === 0 ? CERTIFICATION_REVIEW_MESSAGE : `${CERTIFICATION_REVIEW_MESSAGE} (after fix round ${round})`,
    metadata: { certification_review: true, certification_loop: { loop_id: loopId, round, kind: 'review' } },
    kind: 'review',
    beforeStart: async (newRunId) => {
      const [review] = await db
        .insert(dashboardCertificationReviews)
        .values({ dashboardId: args.dashboardId, runId: newRunId, requestedBy: args.userId, contentHash, loopId, round })
        .returning({ id: dashboardCertificationReviews.id });
      reviewId = review.id;
    },
  });
  if (isRunRefusal(started)) return started;
  return { ...started, reviewId };
}

// ── Continuing and stopping ─────────────────────────────────

async function setStopReason(review: Pick<ReviewRow, 'id' | 'dashboardId'>, reason: CertificationLoopStopReason): Promise<void> {
  await db
    .update(dashboardCertificationReviews)
    .set({ loopStopReason: reason })
    .where(and(
      eq(dashboardCertificationReviews.id, review.id),
      eq(dashboardCertificationReviews.dashboardId, review.dashboardId),
      isNull(dashboardCertificationReviews.loopStopReason),
    ));
}

/**
 * True when the owner (or a collaborator) has a message of their own in the
 * session — waiting, or already started in the moment between the loop step
 * finishing and this check.
 */
async function ownerTookOver(sessionId: string, orgId: string): Promise<boolean> {
  const active = await db
    .select({ metadata: messagesTable.metadata })
    .from(runs)
    .innerJoin(messagesTable, eq(messagesTable.id, runs.messageId))
    .where(and(eq(runs.sessionId, sessionId), eq(runs.orgId, orgId), inArray(runs.status, ['pending', 'queued', 'running'])));
  return active.some((r) => !(r.metadata as MessageMetadata | null)?.certification_loop);
}

async function senderEmailFor(userId: string): Promise<string | undefined> {
  const [row] = await db.select({ email: profiles.email }).from(profiles).where(eq(profiles.id, userId));
  return row?.email ?? undefined;
}

/**
 * Called when a review or fix run completes successfully: take the loop's
 * next step, or record why it stops. Returns true when it started a step,
 * which then holds the session's execution slot (the caller must not start a
 * queued run beside it). Never throws into the run.
 */
export async function continueCertificationLoop(runId: string, sessionId: string, orgId: string): Promise<boolean> {
  try {
    const [run] = await db
      .select({ status: runs.status, actingUserId: runs.actingUserId })
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.orgId, orgId)));
    if (run?.status !== 'completed') return false;
    // The next step is started on behalf of whoever started this one.
    const actingUserId = run.actingUserId;

    const [asReview] = await db
      .select()
      .from(dashboardCertificationReviews)
      .where(eq(dashboardCertificationReviews.runId, runId));
    if (asReview) return await afterReview(asReview, sessionId, orgId, actingUserId);

    const [fixed] = await db
      .select()
      .from(dashboardCertificationReviews)
      .where(eq(dashboardCertificationReviews.fixRunId, runId));
    if (fixed) return await afterFix(fixed, sessionId, orgId, actingUserId);
  } catch (err) {
    console.error(`[certification-loop] Failed to continue after run ${runId}:`, err);
  }
  return false;
}

type ReviewRow = typeof dashboardCertificationReviews.$inferSelect;

async function stop(review: ReviewRow, reason: CertificationLoopStopReason): Promise<false> {
  await setStopReason(review, reason);
  return false;
}

async function afterReview(review: ReviewRow, sessionId: string, orgId: string, actingUserId: string | null): Promise<boolean> {
  if (!review.loopId || review.loopStopReason) return false;

  const [previous] = review.round > 0
    ? await db
        .select()
        .from(dashboardCertificationReviews)
        .where(and(
          eq(dashboardCertificationReviews.loopId, review.loopId),
          eq(dashboardCertificationReviews.round, review.round - 1),
        ))
    : [];

  const outcome = (r: ReviewRow): ReviewOutcome => ({
    status: r.status as CertificationReviewStatus,
    round: r.round,
    widgets: r.widgets ?? [],
    dashboardFindings: r.dashboardFindings ?? [],
  });
  const decision = decideAfterReview(outcome(review), previous ? outcome(previous) : null);
  if (decision.kind === 'stop') return stop(review, decision.reason);
  if (await ownerTookOver(sessionId, orgId)) return stop(review, 'owner_took_over');

  const fixRound = review.round + 1;
  const started = await startCertificationRun({
    sessionId,
    orgId,
    dashboardId: review.dashboardId,
    userId: review.requestedBy,
    actingUserId,
    senderEmail: await senderEmailFor(review.requestedBy),
    message: buildFixMessage(outcome(review), fixRound),
    metadata: { certification_loop: { loop_id: review.loopId, round: fixRound, kind: 'fix' } },
    kind: 'fix',
    beforeStart: async (fixRunId) => {
      await db
        .update(dashboardCertificationReviews)
        .set({ fixRunId })
        .where(and(eq(dashboardCertificationReviews.id, review.id), eq(dashboardCertificationReviews.dashboardId, review.dashboardId)));
    },
  });
  if (isRunRefusal(started)) return stop(review, 'limit_reached');
  return !started.queued;
}

async function afterFix(review: ReviewRow, sessionId: string, orgId: string, actingUserId: string | null): Promise<boolean> {
  if (!review.loopId || review.loopStopReason) return false;
  // Nothing certification vouches for changed: another review would say the same.
  if ((await computeCertificationContentHash(review.dashboardId, orgId)) === review.contentHash) {
    return stop(review, 'no_progress');
  }
  if (await ownerTookOver(sessionId, orgId)) return stop(review, 'owner_took_over');

  const started = await startCertificationReview({
    sessionId,
    orgId,
    dashboardId: review.dashboardId,
    userId: review.requestedBy,
    actingUserId,
    senderEmail: await senderEmailFor(review.requestedBy),
    loopId: review.loopId,
    round: review.round + 1,
  });
  if (isRunRefusal(started)) return stop(review, 'limit_reached');
  return !started.queued;
}

/**
 * A loop run ended without completing (failed or stopped): the loop ends with
 * it. Recorded on the review the run belongs to — its own, or the one it was
 * fixing. First reason wins, so a Stop isn't overwritten by the failure it causes.
 */
export async function stopCertificationLoopForRun(runId: string, reason: 'failed' | 'cancelled'): Promise<void> {
  try {
    await db
      .update(dashboardCertificationReviews)
      .set({ loopStopReason: reason })
      .where(and(
        or(eq(dashboardCertificationReviews.runId, runId), eq(dashboardCertificationReviews.fixRunId, runId)),
        isNull(dashboardCertificationReviews.loopStopReason),
      ));
  } catch (err) {
    console.error(`[certification-loop] Failed to stop the loop for run ${runId}:`, err);
  }
}

// A step hands over to the next within milliseconds; a loop row that has
// neither moved on nor stopped for longer than this was left by a dead process.
const HANDOFF_GRACE_MS = 60 * 1000;
// Runs are killed at an hour (MAX_RUNTIME_MS in agent/run-limits.ts); one still
// "running" after that died with its pod.
const RUN_DEAD_AFTER_MS = 65 * 60 * 1000;

/**
 * True while a loop step is running, waiting, or being handed over for this
 * dashboard: the fix run that follows the latest review, or the moment between
 * one step finishing and the next being created. Certify is refused meanwhile.
 * (A review in flight is getRunningReviewForDashboard's job.)
 */
export async function certificationLoopActive(dashboardId: string, orgId: string): Promise<boolean> {
  const [latest] = await db
    .select({
      loopId: dashboardCertificationReviews.loopId,
      status: dashboardCertificationReviews.status,
      fixRunId: dashboardCertificationReviews.fixRunId,
      loopStopReason: dashboardCertificationReviews.loopStopReason,
      completedAt: dashboardCertificationReviews.completedAt,
    })
    .from(dashboardCertificationReviews)
    .where(eq(dashboardCertificationReviews.dashboardId, dashboardId))
    .orderBy(desc(dashboardCertificationReviews.createdAt))
    .limit(1);
  if (!latest?.loopId || latest.loopStopReason || latest.status === 'running') return false;

  const now = Date.now();
  if (!latest.fixRunId) {
    // Review done, fix run not created yet.
    return Boolean(latest.completedAt && now - latest.completedAt.getTime() < HANDOFF_GRACE_MS);
  }
  const [fixRun] = await db
    .select({ status: runs.status, startedAt: runs.startedAt, createdAt: runs.createdAt, completedAt: runs.completedAt })
    .from(runs)
    .where(and(eq(runs.id, latest.fixRunId), eq(runs.orgId, orgId)));
  if (!fixRun) return false;
  if (fixRun.status === 'running') return Boolean(fixRun.startedAt && now - fixRun.startedAt.getTime() < RUN_DEAD_AFTER_MS);
  if (fixRun.status === 'pending' || fixRun.status === 'queued') return true;
  // Fix run done, next review not created yet.
  return fixRun.status === 'completed' && Boolean(fixRun.completedAt && now - fixRun.completedAt.getTime() < HANDOFF_GRACE_MS);
}
