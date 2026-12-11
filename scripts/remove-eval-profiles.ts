/**
 * Remove profiles the eval harness left behind: the shared `eval@<domain>`
 * profile from before #194, and per-case `eval+<uuid>` profiles orphaned when a
 * run died before its cleanup. See evals/harness/cleanup.ts for what goes and why.
 *
 * The eval suite already runs this sweep at the start of every run
 * (evals/harness/global-setup.ts). Use this script for a one-off or to see what
 * would be removed. A dry run by default: it lists what would go and changes nothing.
 *
 *   npx tsx scripts/remove-eval-profiles.ts [--apply] [--min-age-minutes=N]
 *
 *   --apply              actually delete (in one transaction)
 *   --min-age-minutes=N  only remove eval+ profiles created at least N minutes
 *                        ago (default 60). The shared eval@ profile is always included.
 *
 * Requires the DATABASE_* vars in .env.local (or the environment).
 */
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

async function main() {
  // Import after env is loaded so the db pool picks up DATABASE_* vars.
  const { findEvalProfiles, deleteEvalProfiles, describeEvalProfiles, DEFAULT_MIN_AGE_MINUTES } =
    await import('../evals/harness/cleanup');

  const apply = process.argv.includes('--apply');
  const ageArg = process.argv.find((a) => a.startsWith('--min-age-minutes='));
  const minAgeMinutes = ageArg ? Number(ageArg.split('=')[1]) : DEFAULT_MIN_AGE_MINUTES;
  if (!Number.isFinite(minAgeMinutes) || minAgeMinutes < 0) {
    throw new Error(`Invalid --min-age-minutes: ${ageArg}`);
  }

  const set = await findEvalProfiles({ minAgeMinutes });
  if (set.ids.length === 0) {
    console.log('No eval profiles to remove.');
    process.exit(0);
  }
  for (const line of describeEvalProfiles(set, minAgeMinutes)) console.log(`  ${line}`);

  if (!apply) {
    console.log('\nDry run: nothing deleted. Re-run with --apply to remove these profiles.');
    process.exit(0);
  }

  await deleteEvalProfiles(set.ids);
  console.log(`\nRemoved ${set.ids.length} eval profile(s).`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Removing eval profiles failed:', err);
  process.exit(1);
});
