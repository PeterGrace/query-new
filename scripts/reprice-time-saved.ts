/**
 * Re-price existing time_saved_estimates rows using the CURRENT rate card in
 * src/lib/agent/time-saved-rubric.ts — WITHOUT calling the LLM again.
 *
 * This works because we store the judge's classification (is_analytical,
 * answer_quality, complexity_tier) separately from the hours. Changing policy
 * (the rate card) just means recomputing hours from those stored judgments and
 * stamping the new RUBRIC_VERSION. Run this after editing BASE_HOURS /
 * QUALITY_MULTIPLIER.
 *
 *   npx tsx scripts/reprice-time-saved.ts
 *
 * Requires the DATABASE_* vars in .env.local. No ANTHROPIC_API_KEY needed.
 */
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

async function main() {
  const { db } = await import('@/lib/db');
  const { timeSavedEstimates } = await import('@/lib/db/schema');
  const { eq } = await import('drizzle-orm');
  const { computeHoursSaved, RUBRIC_VERSION } = await import('@/lib/agent/time-saved-rubric');
  type AnswerQuality = import('@/lib/agent/time-saved-rubric').AnswerQuality;
  type ComplexityTier = import('@/lib/agent/time-saved-rubric').ComplexityTier;

  const rows = await db
    .select({
      id: timeSavedEstimates.id,
      isAnalytical: timeSavedEstimates.isAnalytical,
      answerQuality: timeSavedEstimates.answerQuality,
      complexityTier: timeSavedEstimates.complexityTier,
      hoursSaved: timeSavedEstimates.hoursSaved,
      rubricVersion: timeSavedEstimates.rubricVersion,
    })
    .from(timeSavedEstimates);

  console.log(`Re-pricing ${rows.length} row(s) to rubric ${RUBRIC_VERSION}…`);

  let changed = 0;
  let oldTotal = 0;
  let newTotal = 0;

  for (const row of rows) {
    const oldHours = Number(row.hoursSaved);
    const newHours = computeHoursSaved({
      isAnalytical: row.isAnalytical,
      answerQuality: row.answerQuality as AnswerQuality,
      complexityTier: row.complexityTier as ComplexityTier,
    });
    oldTotal += oldHours;
    newTotal += newHours;

    if (newHours !== oldHours || row.rubricVersion !== RUBRIC_VERSION) {
      await db
        .update(timeSavedEstimates)
        .set({ hoursSaved: newHours.toFixed(2), rubricVersion: RUBRIC_VERSION })
        .where(eq(timeSavedEstimates.id, row.id));
      changed++;
    }
  }

  const pct = oldTotal > 0 ? ((newTotal - oldTotal) / oldTotal) * 100 : 0;
  console.log('---');
  console.log(`Updated ${changed} row(s).`);
  console.log(`Total hours: ${oldTotal.toFixed(1)}h → ${newTotal.toFixed(1)}h (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Re-pricing failed:', err);
  process.exit(1);
});
