import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { messages as messagesTable, profiles, runs, sessionMembers } from '@/lib/db/schema';
import { admitRun, checkOrgRunLimits, notifyQueueChanged } from '@/lib/agent/run-admission';
import { llmSetupRefusal } from '@/lib/agent/provider-config';
import { resolveRunClient } from '@/lib/warehouse/adapters/snowflake';
import { executeRun } from '@/lib/agent/run-manager';
import type { RunContext } from '@/lib/agent/run-manager';
import type { PaperRow } from './access';

/** Why the org can't start a run now (its run limits, no LLM set up), or null. */
export async function paperRunRefusal(orgId: string): Promise<string | null> {
  const refusal = await checkOrgRunLimits(orgId);
  if (refusal) return refusal.message;
  return llmSetupRefusal(orgId);
}

/**
 * Starts a paper run that no chat composer sent: "@query" in a comment
 * thread, or the draft of a paper made from a chat. The message lands in the
 * paper's chat like one typed there, and the run is admitted, queued and
 * executed by the same rules as POST /api/chat. The caller has checked that
 * `user` may edit the paper.
 */
export async function startPaperRun(input: {
  paper: PaperRow;
  /** realUserId: the admin impersonating user (getAuthenticatedUser), recorded on the run for its audit events. */
  user: { id: string; email: string; realUserId?: string };
  orgId: string;
  message: string;
  /** What the paper's chat shows for `message`, when that is model input rather than readable text. */
  displayText?: string;
  /** The host the request came in on, for links the run writes. */
  appUrl?: string;
  /** The paper chat's messages before this one, as stored (a queued run reads them back from there). Default none. */
  history?: RunContext['history'];
  /** Drafting a paper made from a chat: the run replays the whole history (kept on the message, for a queued run). */
  draft?: boolean;
}): Promise<{ runId: string } | { error: string }> {
  const { paper, user, orgId, message } = input;
  const refusal = await paperRunRefusal(orgId);
  if (refusal) return { error: refusal };

  const snowflakeConn = await resolveRunClient({ purpose: 'agent-run', orgId, requesterId: user.id, ownerId: paper.userId });
  const metadata = { ...(input.draft && { paper_draft: true }), ...(input.displayText && { display_text: input.displayText }) };
  const [saved] = await db
    .insert(messagesTable)
    .values({ sessionId: paper.sessionId, role: 'user', content: message, createdByUserId: user.id, ...(Object.keys(metadata).length > 0 && { metadata }) })
    .returning({ id: messagesTable.id });
  const status = await admitRun(paper.sessionId, orgId);
  const [run] = await db
    .insert(runs)
    .values({ sessionId: paper.sessionId, userId: user.id, actingUserId: user.realUserId ?? null, messageId: saved.id, status, surface: 'paper', paperId: paper.id, orgId })
    .returning({ id: runs.id });
  if (status === 'queued') {
    await notifyQueueChanged(paper.sessionId);
    return { runId: run.id };
  }
  const members = await db
    .select({ email: profiles.email, role: sessionMembers.role })
    .from(sessionMembers)
    .innerJoin(profiles, eq(sessionMembers.userId, profiles.id))
    .where(eq(sessionMembers.sessionId, paper.sessionId));
  void executeRun({
    runId: run.id,
    sessionId: paper.sessionId,
    userId: user.id,
    message,
    // A thread request is self-contained: the thread and the paper are in the message and the prompt.
    history: input.history ?? [],
    snowflakeConn,
    senderEmail: user.email,
    sessionParticipants: members.map((m) => ({ email: m.email ?? '', role: m.role })),
    paperId: paper.id,
    ...(input.draft && { isPaperDraft: true }),
    appUrl: input.appUrl,
  }).catch((err) => console.error(`[paper] Unhandled error in run ${run.id}:`, err));
  return { runId: run.id };
}
