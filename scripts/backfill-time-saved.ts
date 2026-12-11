/**
 * Backfill analyst-hours-saved estimates over historical conversations so the
 * "Hours Saved" chart on /usage isn't empty on day one. Also doubles as the
 * calibration set: run it, eyeball ~20 rows against reality, and tune the rate
 * card in src/lib/agent/time-saved-rubric.ts before anyone relies on the totals.
 *
 * Scores every *settled* session (last activity before today) that has a
 * completed run and hasn't been evaluated yet. Idempotent — safe to re-run; the
 * unique constraint on session_id skips anything already scored.
 *
 *   npx tsx scripts/backfill-time-saved.ts [--days=N] [maxSessions]
 *
 *   --days=N     only score sessions whose last activity was in the last N days
 *                (e.g. --days=7 for a one-week backfill). Omit for all history.
 *   maxSessions  hard cap on how many sessions to score this run (default 5000).
 *
 * Requires ANTHROPIC_API_KEY and the DATABASE_* vars in .env.local.
 */
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

async function main() {
  // Import after env is loaded so the db pool picks up DATABASE_* vars.
  const { selectSettledSessions, processSettledSessions } = await import(
    '@/lib/scheduler/time-saved-job'
  );

  const daysArg = process.argv.find((a) => a.startsWith('--days='));
  const sinceDays = daysArg ? Number(daysArg.split('=')[1]) : undefined;
  const maxArg = process.argv.slice(2).find((a) => /^\d+$/.test(a));
  const maxSessions = maxArg ? Number(maxArg) : 5000;
  const BATCH = 200;

  console.log(
    sinceDays === undefined
      ? `Backfilling all settled history (cap ${maxSessions})…`
      : `Backfilling last ${sinceDays} day(s) of settled sessions (cap ${maxSessions})…`,
  );

  let totalEvaluated = 0;
  let totalSkipped = 0;
  let totalHours = 0;

  // selectSettledSessions excludes already-evaluated sessions, so each batch
  // naturally advances as we insert estimates — loop until it comes back empty.
  for (let processed = 0; processed < maxSessions; ) {
    const limit = Math.min(BATCH, maxSessions - processed);
    const sessions = await selectSettledSessions({ sinceDays, limit });
    if (sessions.length === 0) break;

    console.log(`Evaluating batch of ${sessions.length} (${processed} done so far)…`);
    const { evaluated, skipped, totalHours: h } = await processSettledSessions(sessions);
    totalEvaluated += evaluated;
    totalSkipped += skipped;
    totalHours += h;
    processed += sessions.length;
  }

  console.log('---');
  console.log(`Backfill complete: ${totalEvaluated} evaluated, ${totalSkipped} skipped, ${totalHours.toFixed(1)}h saved total`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
