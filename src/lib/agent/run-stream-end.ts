import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { runEvents } from '@/lib/db/schema';

/** The error a cancelled run's stream ends with: the runner's own, or the cancel's or the sweep's when the runner is gone. */
export const CANCELLED_RUN_ERROR = 'Run was cancelled';

/** Whether the run's event stream already has its `done`. */
export async function runStreamEnded(runId: string): Promise<boolean> {
  const [row] = await db
    .select({ seq: runEvents.seq })
    .from(runEvents)
    .where(and(eq(runEvents.runId, runId), eq(runEvents.type, 'done')))
    .limit(1);
  return row !== undefined;
}

/**
 * Ends a run's event stream for a run no process is executing any more, as
 * failRun (zidane/run.ts) would have: an `error`, then `done`. Without `done`
 * an open session stream shows the run as running until the page is reloaded.
 *
 * Both events take the run's next seqs and are NOTIFYed in the same statement,
 * so the notifies go out on commit, once the rows are readable. Nothing is
 * written if the run already has a `done`. Returns whether it wrote them.
 *
 * `exec`: a transaction, to commit the events with what else it writes (the
 * stale-run sweep's status change).
 */
export async function endRunStream(
  runId: string,
  sessionId: string,
  error: string,
  exec: Pick<typeof db, 'execute'> = db,
): Promise<boolean> {
  const errorEvent = JSON.stringify({ type: 'error', error });
  const doneEvent = JSON.stringify({ type: 'done', content: sessionId });
  const res = await exec.execute(sql`
    WITH ev AS (
      INSERT INTO app.run_events (run_id, seq, type, data)
      SELECT ${runId}::uuid, last.seq + chunk.n, chunk.type, chunk.data
      FROM (SELECT COALESCE(MAX(seq), 0) AS seq FROM app.run_events WHERE run_id = ${runId}) AS last,
           (VALUES (1, 'error', ${errorEvent}::jsonb), (2, 'done', ${doneEvent}::jsonb)) AS chunk (n, type, data)
      WHERE NOT EXISTS (SELECT 1 FROM app.run_events WHERE run_id = ${runId} AND type = 'done')
      RETURNING seq
    )
    SELECT pg_notify('run_events', concat(${runId}::text, ':', seq)),
           pg_notify('session_events', concat(${sessionId}::text, ':', ${runId}::text, ':', seq))
    FROM ev
  `);
  return res.rows.length > 0;
}
