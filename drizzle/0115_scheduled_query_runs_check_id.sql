-- migrate:per-statement
-- A run records the check it ran (DAT-1284). scheduled_query_runs is written on
-- every scheduled run, so:
-- * ADD COLUMN of a nullable column without a default changes the catalog
--   only, no table rewrite; its brief ACCESS EXCLUSIVE lock is waited for under
--   the per-statement lock_timeout and retried.
-- * The foreign key is added NOT VALID (no scan), then validated apart: a scan
--   under SHARE UPDATE EXCLUSIVE, so reads and writes go on.
-- * The index is built CONCURRENTLY.
--
-- No backfill: runs before this, and runs an older build inserts during a
-- deploy or rollback, keep null; readers take null as the job's own columns
-- (check #1). Deleting a check sets its runs' check_id to null.
--
-- Safe to re-run: IF NOT EXISTS, the constraint is guarded, validating a valid
-- constraint is a no-op, and the migrator drops an INVALID index left by an
-- interrupted build before the retry.
ALTER TABLE "app"."scheduled_query_runs" ADD COLUMN IF NOT EXISTS "check_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."scheduled_query_runs"
    ADD CONSTRAINT "scheduled_query_runs_check_id_scheduled_query_checks_id_fk"
    FOREIGN KEY ("check_id") REFERENCES "app"."scheduled_query_checks"("id") ON DELETE set null ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
ALTER TABLE "app"."scheduled_query_runs" VALIDATE CONSTRAINT "scheduled_query_runs_check_id_scheduled_query_checks_id_fk";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_scheduled_query_runs_check_id" ON "app"."scheduled_query_runs" USING btree ("check_id");
