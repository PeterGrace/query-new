-- Scheduled query checks (DAT-1284): a job runs several checks, each with its
-- own SQL, threshold and schedule, in its job's org. A new table older builds
-- never read or write. Backfilled in 0114.
--
-- One live check #1 (position 0) per job: the job row mirrors it, and PATCH
-- writes positions so that no two live checks are ever at 0 (applyCheckWrites).
-- The org_isolation policy is the same as drizzle/0075_rls_policies.sql's and,
-- like those, inert until RLS is enabled on the table.
--
-- Safe to re-run: IF NOT EXISTS, and the constraints and policy are guarded.
CREATE TABLE IF NOT EXISTS "app"."scheduled_query_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scheduled_query_id" uuid NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"label" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"sql_query" text NOT NULL,
	"threshold_enabled" boolean DEFAULT false NOT NULL,
	"threshold_metric" text NOT NULL,
	"threshold_column" text,
	"threshold_operator" text NOT NULL,
	"threshold_value" numeric(20, 6) NOT NULL,
	"alert_message" text,
	"cron_expression" text NOT NULL,
	"schedule_label" text NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"last_run_at" timestamp with time zone,
	"next_run_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."scheduled_query_checks"
    ADD CONSTRAINT "scheduled_query_checks_scheduled_query_id_scheduled_queries_id_fk"
    FOREIGN KEY ("scheduled_query_id") REFERENCES "app"."scheduled_queries"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."scheduled_query_checks"
    ADD CONSTRAINT "scheduled_query_checks_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_scheduled_query_checks_query_id" ON "app"."scheduled_query_checks" USING btree ("scheduled_query_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_scheduled_query_checks_due" ON "app"."scheduled_query_checks" USING btree ("next_run_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_scheduled_query_checks_org_id" ON "app"."scheduled_query_checks" USING btree ("org_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_scheduled_query_checks_first" ON "app"."scheduled_query_checks" USING btree ("scheduled_query_id") WHERE "position" = 0 AND "deleted_at" IS NULL;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'scheduled_query_checks' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."scheduled_query_checks" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
