import { getPool } from '@/lib/db';

/**
 * Nudge everyone watching the session (its /stream) to reload the plan after a
 * user's edit, or after a dead run's links are dropped (its stream has ended).
 * The agent's own edits need none: they travel as `plan` run events.
 * Cosmetic, so a failure is logged, never thrown.
 */
export async function notifyPlanChanged(sessionId: string): Promise<void> {
  try {
    const client = await getPool().connect();
    try {
      await client.query(`SELECT pg_notify('session_events', $1)`, [`${sessionId}:__plan__:0`]);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error(`[plan] Failed to notify plan change for session ${sessionId}:`, err);
  }
}
