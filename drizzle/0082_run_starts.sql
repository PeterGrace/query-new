-- migrate:per-statement
-- run_starts: one row per run created, so the org's maxRunsPerHour count
-- (src/lib/agent/org-run-limits.ts) outlives the run (DAT-1450). Deleting a
-- conversation cascades its runs away (runs.session_id is ON DELETE CASCADE),
-- which lowered the count. No FK to runs, so a start stays when its run goes.
--
-- A trigger on runs writes the row, in the run insert's transaction, so every
-- place that creates a run is covered, older builds' included while they still
-- run. It runs as the inserting role: under RLS (the org_isolation policy below,
-- the same as drizzle/0075_rls_policies.sql's) its org is the run's, which the
-- runs policy has just checked. The retention pass deletes rows older than a
-- day (src/lib/scheduler/retention-purge.ts).
--
-- Per statement (scripts/migrate.mjs), so the trigger takes its lock on runs
-- alone. The backfill comes after the trigger, so a run created in between is
-- written by one or the other (ON CONFLICT for both); it covers the last hour,
-- all the count reads.
--
-- Safe to re-run: IF NOT EXISTS, the constraint and policy are guarded, the
-- function is replaced, the trigger dropped and created again, and the
-- backfill skips starts already there.
CREATE TABLE IF NOT EXISTS "app"."run_starts" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."run_starts" ADD CONSTRAINT "run_starts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_run_starts_org_started" ON "app"."run_starts" USING btree ("org_id","started_at");--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'run_starts' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."run_starts" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "app"."runs_record_start"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "app"."run_starts" ("run_id", "org_id", "started_at")
  VALUES (NEW."id", NEW."org_id", COALESCE(NEW."created_at", now()))
  ON CONFLICT ("run_id") DO NOTHING;
  RETURN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  DROP TRIGGER IF EXISTS "runs_record_start" ON "app"."runs";
  CREATE TRIGGER "runs_record_start" AFTER INSERT ON "app"."runs"
    FOR EACH ROW EXECUTE FUNCTION "app"."runs_record_start"();
END $$;--> statement-breakpoint
INSERT INTO "app"."run_starts" ("run_id", "org_id", "started_at")
SELECT "id", "org_id", "created_at" FROM "app"."runs"
WHERE "created_at" >= now() - INTERVAL '1 hour'
ON CONFLICT ("run_id") DO NOTHING;
