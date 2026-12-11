-- In-app eval runs (DAT-1519): eval_runs and their per-case eval_case_results,
-- both org-scoped. New tables: older builds never read or write them.
--
-- The org_isolation policies are the same as drizzle/0075_rls_policies.sql's
-- and, like those, inert until RLS is enabled on the table. The app reads and
-- writes these tables only inside runWithOrg(orgId) (the stale-run sweep
-- excepted, under runCrossOrg).
--
-- Safe to re-run: IF NOT EXISTS, and the constraints and policies are guarded.
CREATE TABLE IF NOT EXISTS "app"."eval_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"started_by" uuid,
	"trigger" text DEFAULT 'manual' NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"config_version" integer NOT NULL,
	"case_ids" text[] NOT NULL,
	"judge_model" text,
	"case_count" integer DEFAULT 0 NOT NULL,
	"passed_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"errored_count" integer DEFAULT 0 NOT NULL,
	"not_graded_count" integer DEFAULT 0 NOT NULL,
	"score" double precision,
	"heartbeat_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"error" text,
	CONSTRAINT "eval_runs_trigger_check" CHECK (trigger IN ('manual','scheduled')),
	CONSTRAINT "eval_runs_status_check" CHECK (status IN ('queued','running','completed','failed','cancelled'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app"."eval_case_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"eval_run_id" uuid NOT NULL,
	"case_id" text NOT NULL,
	"position" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"score" double precision,
	"grades" jsonb,
	"answer" text,
	"sql" jsonb,
	"agent_run_id" uuid,
	"session_id" uuid,
	"duration_ms" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eval_case_results_run_case_key" UNIQUE("eval_run_id","case_id"),
	CONSTRAINT "eval_case_results_status_check" CHECK (status IN ('pending','running','passed','failed','errored','not_graded','cancelled'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."eval_case_results" ADD CONSTRAINT "eval_case_results_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."eval_case_results" ADD CONSTRAINT "eval_case_results_eval_run_id_eval_runs_id_fk" FOREIGN KEY ("eval_run_id") REFERENCES "app"."eval_runs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."eval_case_results" ADD CONSTRAINT "eval_case_results_agent_run_id_runs_id_fk" FOREIGN KEY ("agent_run_id") REFERENCES "app"."runs"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."eval_case_results" ADD CONSTRAINT "eval_case_results_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."eval_runs" ADD CONSTRAINT "eval_runs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."eval_runs" ADD CONSTRAINT "eval_runs_started_by_profiles_id_fk" FOREIGN KEY ("started_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_eval_case_results_run_position" ON "app"."eval_case_results" USING btree ("eval_run_id","position");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_eval_case_results_org_id" ON "app"."eval_case_results" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_eval_case_results_agent_run" ON "app"."eval_case_results" USING btree ("agent_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_eval_case_results_session" ON "app"."eval_case_results" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_eval_runs_org_created" ON "app"."eval_runs" USING btree ("org_id","created_at","id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "eval_runs_one_active_per_org" ON "app"."eval_runs" USING btree ("org_id") WHERE status IN ('queued', 'running');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_eval_runs_started_by" ON "app"."eval_runs" USING btree ("started_by");
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'eval_runs' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."eval_runs" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'eval_case_results' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."eval_case_results" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
