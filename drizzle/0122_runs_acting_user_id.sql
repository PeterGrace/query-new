-- migrate:per-statement
-- Who really started a run (DAT-1971): the admin who started it while
-- impersonating runs.user_id, else null. Set by the web routes that start
-- runs, read when the run is claimed (src/lib/agent/zidane/run.ts), so the
-- audit events its tools record name the admin as the actor and the user as
-- actingAs, as a web request's do (src/lib/audit.ts). Attribution only: the
-- run still acts as user_id.
--
-- Expand only. runs is written on every message, so each step is its own
-- statement with the least lock it can take:
--   - ADD COLUMN of a nullable column without a default: a catalog change,
--     no rewrite; its brief ACCESS EXCLUSIVE lock is waited for under the
--     per-statement lock_timeout and retried.
--   - The foreign key is added NOT VALID (no scan under the lock that blocks
--     writes), then validated on its own: VALIDATE CONSTRAINT takes SHARE
--     UPDATE EXCLUSIVE, which app reads and writes don't wait behind. Every
--     existing row is null, so it passes.
--   - ON DELETE SET NULL looks rows up by acting_user_id when a profile is
--     deleted: a partial index (it is rarely set), built CONCURRENTLY.
--
-- No backfill: nothing recorded who started past runs. Older builds sharing
-- the database neither read nor write it; the runs they insert leave it null
-- and record the run's user as the actor, as before.
--
-- Safe to re-run: IF NOT EXISTS, a duplicate_object guard, and VALIDATE of a
-- valid constraint does nothing.
ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "acting_user_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."runs" ADD CONSTRAINT "runs_acting_user_id_profiles_id_fk" FOREIGN KEY ("acting_user_id") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
ALTER TABLE "app"."runs" VALIDATE CONSTRAINT "runs_acting_user_id_profiles_id_fk";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_runs_acting_user" ON "app"."runs" USING btree ("acting_user_id") WHERE acting_user_id IS NOT NULL;
