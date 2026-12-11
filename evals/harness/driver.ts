import { executeRun, type RunContext } from '@/lib/agent/run-manager';
import { waitForMemoryExtraction } from '@/lib/agent/memory-extractor';
import { createCaseProfile, seedRun, cleanupSession, deleteProfile } from './seed';
import { getEvalConnection } from './snowflake';
import { reconstructTrace } from '@/lib/evals/trace';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { pooledSnowflakeClient } from '@/lib/warehouse/adapters/snowflake';
import { INFRA_RETRIES, RETRY_DELAY_MS, isRetryableRunError } from './retry';
import type { RunTranscript } from '@/lib/agent/zidane/run-transcript';
import type { EvalCase, RunTrace } from './types';

/**
 * Drive one eval case through the *real* agent loop and return its trace, with
 * the run's transcript (system prompt, messages, tool calls) for its trajectory.
 *
 * Seeds a throwaway profile + DB rows, runs `executeRun` to completion (it
 * persists everything itself), reconstructs the observable trace from
 * run_events, then deletes the profile (cascading every row the run created,
 * including the agent's `memory` files — see seed.ts for why that matters).
 * Cleanup runs even if the agent throws.
 */
export async function runAgentCase(evalCase: EvalCase): Promise<RunTrace> {
  const profileId = await createCaseProfile();
  const conn = await getEvalConnection();
  const seeded = await seedRun({ profileId, mode: evalCase.mode, prompt: evalCase.prompt });

  let transcript: RunTranscript | undefined;
  const ctx: RunContext = {
    runId: seeded.runId,
    sessionId: seeded.sessionId,
    userId: profileId,
    message: evalCase.prompt,
    history: evalCase.history ?? [],
    snowflakeConn: pooledSnowflakeClient(conn),
    isBuilder: evalCase.mode === 'builder',
    dashboardId: seeded.dashboardId,
    dryRunLinear: true,
    storyBlocks: evalCase.storyBlocks,
    onTranscript: (t) => {
      transcript = t;
    },
  };

  const start = Date.now();
  try {
    await executeRun(ctx);
    const durationMs = Date.now() - start;
    // Memory extraction records its claude_calls row after executeRun returns; let it
    // land so the trace's cost includes it. durationMs excludes it: it runs after the answer.
    await waitForMemoryExtraction(seeded.runId).catch(() => {});
    return { ...(await reconstructTrace(SINGLE_ORG_ID, seeded.runId, durationMs)), transcript };
  } finally {
    // executeRun kicks off memory extraction fire-and-forget; wait for it here
    // so its claude_calls insert doesn't race the cascaded run deletion below.
    await waitForMemoryExtraction(seeded.runId).catch(() => {});
    // Session first (explicit, in case the profile delete fails), then the
    // profile, which cascades agent_memories / workflows / drafts.
    await cleanupSession(seeded.sessionId).catch(() => {});
    await deleteProfile(profileId).catch(() => {});
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Drive one case, retrying the whole run when it dies on a retryable transport
 * error (see retry.ts for why, and for what counts as one). Each attempt gets a
 * fresh profile/session from `runAgentCase`, so a retry is a clean run rather
 * than a resumed one.
 *
 * The returned trace carries `attempts` / `retriedErrors` / `infraFailure` so a
 * graded result can say *why* it scored 0 — a genuine routing miss and a 529
 * are otherwise both just 0.00 in the accuracy column.
 */
export async function runAgentCaseWithRetry(
  evalCase: EvalCase,
  retries = INFRA_RETRIES,
): Promise<RunTrace> {
  const retriedErrors: string[] = [];
  let trace = await runAgentCase(evalCase);

  while (
    retriedErrors.length < retries &&
    trace.status === 'failed' &&
    isRetryableRunError(trace.error)
  ) {
    retriedErrors.push(trace.error ?? 'unknown error');
    // eslint-disable-next-line no-console
    console.warn(
      `[eval] ${evalCase.id}: run failed on a transport error (${trace.error}) — ` +
        `retrying attempt ${retriedErrors.length + 1}/${retries + 1}`,
    );
    if (RETRY_DELAY_MS > 0) await sleep(RETRY_DELAY_MS);
    trace = await runAgentCase(evalCase);
  }

  return {
    ...trace,
    attempts: retriedErrors.length + 1,
    retriedErrors,
    infraFailure: trace.status === 'failed' && isRetryableRunError(trace.error),
  };
}
