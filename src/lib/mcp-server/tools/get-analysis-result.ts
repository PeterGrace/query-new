import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { dashboards, messages as messagesTable, runs, sessions } from '@/lib/db/schema';
import { ResolvedToken } from '../tokens';
import { analysisUrl, errorExcerpt, formatResult } from './format';
import { isPlainChatSession, loadRunAnswer } from './run-analysis';

/** Run states that mean there is nothing left to wait for. */
const TERMINAL_RUN_STATUSES = ['completed', 'failed', 'cancelled'];

/**
 * Suggested gap between polls, quoted to the model in the "still running" text.
 *
 * Deliberately coarse. This tool shares `run_analysis`'s per-minute budget, so
 * a caller that checks every second would spend the whole window on polling and
 * then be unable to start an analysis at all.
 */
const SUGGESTED_POLL_SECONDS = 30;

export interface GetAnalysisResultInput {
  session_id: string;
}

export interface GetAnalysisResultResult {
  text: string;
  isError: boolean;
  sessionId: string | null;
  runId: string | null;
  /** The run's own state, for the audit row. Null when there is no run to read. */
  status: string | null;
}

/** LLM-facing tool description. This text is prompt engineering — see RFC §6. */
export const GET_ANALYSIS_RESULT_DESCRIPTION = `Fetch the current state and latest answer of an analysis that has already been started, without running anything.

Use this whenever you have a Session ID and want the result rather than new work:

- A previous run_analysis call returned "still running" or timed out client-side. This is the tool that closes that gap — it returns the answer once the analysis lands.
- You want to re-read an analysis from earlier in the conversation whose text you no longer have.

This is cheap and read-only: it reads the stored conversation and returns immediately. It does NOT re-run the analysis and does NOT touch the data warehouse. Calling run_analysis with the same session_id would instead start a *new* analysis and bill the warehouse again, so prefer this tool for anything that is just "what did that come back with?".

Returns one of: the written answer (analysis finished), a still-running status (check again in about ${SUGGESTED_POLL_SECONDS} seconds), or the failure reason.

Only ask a genuinely new question through run_analysis.`;

/**
 * Reads back an analysis the caller already started.
 *
 * The counterpart to `runAnalysis`'s timeout path. That path hands the caller a
 * session id and a link and lets the run finish server-side, but until now the
 * only tool that accepted a session id was `run_analysis` itself — which
 * *appends a new question* to the session and spends warehouse time doing it.
 * An agent whose call timed out therefore had no way to collect the answer it
 * had already paid for. This closes that loop with pure reads.
 *
 * Identity comes from `auth.userId`, never from an argument, exactly as in
 * `runAnalysis`: the schema has no user parameter, so a prompt-injected
 * conversation cannot read somebody else's session (RFC §6, §8).
 */
export async function getAnalysisResult(
  input: GetAnalysisResultInput,
  auth: ResolvedToken,
  baseUrl: string,
): Promise<GetAnalysisResultResult> {
  const notFound = {
    text: 'That session_id does not exist or belongs to someone else. Check the Session ID printed at the end of the earlier run_analysis result.',
    isError: true,
    sessionId: null,
    runId: null,
    status: null,
  };

  // session_id comes from the model, so it is untrusted: ownership is checked
  // here rather than assumed from the fact that we handed the id out earlier.
  // Reads are in the token's org; a session in another org is not found.
  const [session] = await db
    .select({
      id: sessions.id,
      userId: sessions.userId,
      isBuilder: sessions.isBuilder,
      workflowId: sessions.workflowId,
    })
    .from(sessions)
    .where(and(eq(sessions.id, input.session_id), eq(sessions.orgId, auth.orgId)));

  if (!session || session.userId !== auth.userId) return notFound;

  // Same session shapes `run_analysis` will talk to, and for a related reason:
  // this tool is documented as reading back an analysis, and `run_analysis` is
  // the only writer that can produce one here. Widening the read side to
  // dashboard, workflow and builder sessions would turn a result-fetcher into a
  // way to pull any stored conversation's text into a Claude context, which is
  // a larger surface than the timeout gap this exists to close.
  const [backingDashboard] = await db
    .select({ id: dashboards.id })
    .from(dashboards)
    .where(and(eq(dashboards.sessionId, session.id), eq(dashboards.orgId, auth.orgId)))
    .limit(1);

  if (!isPlainChatSession({ ...session, backsDashboard: Boolean(backingDashboard) })) {
    // Same text as the miss above. The distinction is real to us but useless to
    // the caller, and spelling it out would confirm that a session id they were
    // not given does exist.
    return notFound;
  }

  // The caller's own newest run — not the session's.
  //
  // Owning a session is not the same as being the only person who runs
  // analyses in it. A session can carry collaborators (`session_members`), and
  // /api/chat auto-admits any signed-in user as an *editor* on a session marked
  // public, so "the newest run here" can belong to somebody else. Returning it
  // would report a stranger's status and, worse, hand their answer back as the
  // reply to the question this caller asked — putting text they steered
  // straight into the caller's model context. Scoping by user id is what keeps
  // this tool answering about the caller's own work.
  const [run] = await db
    .select({
      id: runs.id,
      status: runs.status,
      error: runs.error,
      createdAt: runs.createdAt,
      startedAt: runs.startedAt,
    })
    .from(runs)
    .where(and(eq(runs.sessionId, session.id), eq(runs.userId, auth.userId), eq(runs.orgId, auth.orgId)))
    .orderBy(desc(runs.createdAt))
    .limit(1);

  if (!run) {
    return {
      text: `You have not run an analysis in that session. Use run_analysis to start one. Session: ${analysisUrl(session.id, baseUrl)}`,
      isError: true,
      sessionId: session.id,
      runId: null,
      status: null,
    };
  }

  if (!TERMINAL_RUN_STATUSES.includes(run.status)) {
    const stateLabel = run.status === 'running' ? 'still running' : `waiting to start (${run.status})`;

    return {
      text: [
        `The analysis is ${stateLabel} and has not produced an answer yet.`,
        '',
        `Call get_analysis_result again with session_id="${session.id}" in about ${SUGGESTED_POLL_SECONDS} seconds. Do NOT call run_analysis to check on it — that would start a second analysis instead of returning this one.`,
        '',
        `Full report (it will fill in as the analysis finishes): ${analysisUrl(session.id, baseUrl)}`,
      ].join('\n'),
      isError: false,
      sessionId: session.id,
      runId: run.id,
      status: run.status,
    };
  }

  if (run.status === 'failed') {
    return {
      text: `Analysis failed: ${errorExcerpt(run.error)}. Rephrasing the question or narrowing the time range often helps — that takes a fresh run_analysis call. Session: ${analysisUrl(session.id, baseUrl)}`,
      isError: true,
      sessionId: session.id,
      runId: run.id,
      status: run.status,
    };
  }

  if (run.status === 'cancelled') {
    return {
      text: `The analysis was cancelled before it finished. Session: ${analysisUrl(session.id, baseUrl)}`,
      isError: true,
      sessionId: session.id,
      runId: run.id,
      status: run.status,
    };
  }

  const answer = run.startedAt
    // Anchored to the moment the run was claimed, taking the *first* assistant
    // message at or after it — the same read `run_analysis` performs, so both
    // tools resolve one run to one answer identically. Anchoring on the run's
    // triggering question instead would return the previous run's answer for a
    // queued follow-up, whose question is written before the run ahead of it
    // replies; loadRunAnswer carries the reasoning.
    ? await loadRunAnswer(session.id, run.startedAt, auth.orgId)
    // `runs.started_at` stays null until executeRun claims the run, so a
    // terminal run that never got claimed still needs an answer path. Time-
    // bounding on the run's createdAt is weaker than the anchor above — it
    // cannot tell two answers written after this run apart — but it is bounded
    // to this caller's own runs, so the worst case is their own adjacent turn
    // rather than somebody else's.
    : await loadLatestAnswer(session.id, run.createdAt);

  if (!answer) {
    return {
      text: `The analysis completed, but its answer could not be matched to this run (another run in the session may have started before it was saved). Read it in the session: ${analysisUrl(session.id, baseUrl)}`,
      isError: true,
      sessionId: session.id,
      runId: run.id,
      status: run.status,
    };
  }

  return {
    text: formatResult(answer, session.id, baseUrl),
    isError: false,
    sessionId: session.id,
    runId: run.id,
    status: run.status,
  };
}

/**
 * The assistant message belonging to the run we just read.
 *
 * Bounded below by the run's own `createdAt` rather than simply taking the
 * newest assistant row: a session accumulates turns, and returning an older
 * turn's answer as if it were this run's is the failure this tool exists to
 * avoid. If the completed run wrote nothing after it started, the honest answer
 * is "no written answer", not the previous question's conclusion.
 */
async function loadLatestAnswer(
  sessionId: string,
  runCreatedAt: Date | null,
): Promise<string | null> {
  const rows = await db
    .select({ content: messagesTable.content, createdAt: messagesTable.createdAt })
    .from(messagesTable)
    .where(and(eq(messagesTable.sessionId, sessionId), eq(messagesTable.role, 'assistant')))
    .orderBy(desc(messagesTable.createdAt))
    .limit(1);

  const [latest] = rows;
  if (!latest?.content) return null;

  if (runCreatedAt && latest.createdAt && latest.createdAt < runCreatedAt) return null;

  return latest.content;
}
