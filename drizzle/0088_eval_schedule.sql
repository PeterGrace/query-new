-- Scheduled eval runs and StackBlitz's harness results (DAT-1522), on
-- eval_runs (0087):
--   * trigger 'harness': `npm run eval` records its finished run in the
--     deployment's org (EVAL_RESULTS_TO_DB=1), with its pack in `pack` and no
--     evals.yaml version, so config_version becomes nullable (a scheduled run
--     refused before it read evals.yaml has none either);
--   * regressions_notified_at: a completed scheduled run's newly failing cases
--     are told to the org's admins once.
-- No new table: eval_runs' org_isolation policy (0087) covers the new columns.
-- Older builds never write 'harness' and don't read the new columns.
--
-- Safe to re-run: the check is dropped if present and re-added, DROP NOT NULL
-- is idempotent, and the columns are IF NOT EXISTS.
ALTER TABLE "app"."eval_runs" DROP CONSTRAINT IF EXISTS "eval_runs_trigger_check";--> statement-breakpoint
ALTER TABLE "app"."eval_runs" ALTER COLUMN "config_version" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."eval_runs" ADD COLUMN IF NOT EXISTS "pack" text;--> statement-breakpoint
ALTER TABLE "app"."eval_runs" ADD COLUMN IF NOT EXISTS "regressions_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."eval_runs" ADD CONSTRAINT "eval_runs_trigger_check" CHECK (trigger IN ('manual','scheduled','harness'));
