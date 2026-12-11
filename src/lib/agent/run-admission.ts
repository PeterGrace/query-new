import { and, desc, eq } from 'drizzle-orm';
import { db, getPool } from '@/lib/db';
import { runs } from '@/lib/db/schema';

// Admission is two steps. Every run creator first asks checkOrgRunLimits (the
// org's run limits and warehouse caps, org-run-limits.ts) before it writes or connects anything, so a
// refusal leaves nothing behind; then admitRun takes or queues for the
// session's slot right before inserting the run, where the slot decision has
// always been. Deciding the slot earlier, before a seconds-long warehouse
// connect, could queue a run behind one that finished meanwhile, with nothing
// left to start it.
export { checkOrgRunLimits, isRunRefusal, type RunRefusal } from './org-run-limits';

/**
 * One run at a time per session — the invariant every entry point has to honor.
 *
 * A session's runs share mutable state: conversation history, session memory,
 * the dashboard snapshot, and the single Snowflake connection. Two analyses
 * executing at once interleave their writes into all of it, and the second
 * one's history is missing the first one's answer. So a new run either takes
 * the execution slot (`pending`, caller starts it) or waits for it (`queued`,
 * `startNextQueuedRun` starts it when the current run reaches a terminal
 * state).
 *
 * Only `running` counts as holding the slot, matching what /api/chat has always
 * done. `pending` is deliberately excluded: it is the sub-second window between
 * inserting a run and `executeRun` flipping it to `running`, and treating it as
 * active would let one crashed process wedge a session permanently — no later
 * message could ever be admitted.
 */
export async function admitRun(sessionId: string, orgId: string): Promise<'pending' | 'queued'> {
  const [activeRun] = await db
    .select({ id: runs.id, status: runs.status })
    .from(runs)
    .where(and(eq(runs.sessionId, sessionId), eq(runs.orgId, orgId), eq(runs.status, 'running')))
    .orderBy(desc(runs.createdAt))
    .limit(1);

  return activeRun ? 'queued' : 'pending';
}

/** Tell every session participant the queue changed, so the UI reflects it. */
export async function notifyQueueChanged(sessionId: string): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query(`SELECT pg_notify('session_events', $1)`, [`${sessionId}:__queue__:0`]);
  } finally {
    client.release();
  }
}
