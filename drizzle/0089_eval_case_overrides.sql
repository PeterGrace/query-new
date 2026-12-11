-- Overrides of repo eval cases (DAT-1537): an admin's edits of the deployment
-- pack's cases on the Evals page, one per org, pack and case, tied to the
-- case's catalog hash (base_hash). New table: older builds never read or write it.
--
-- The org_isolation policy is the same as drizzle/0075_rls_policies.sql's and,
-- like those, inert until RLS is enabled on the table. The org FK cascades: an
-- override means nothing without its org.
--
-- Safe to re-run: IF NOT EXISTS, and the constraints and the policy are guarded.
CREATE TABLE IF NOT EXISTS "app"."eval_case_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"pack" text NOT NULL,
	"case_id" text NOT NULL,
	"base_hash" text NOT NULL,
	"patch" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eval_case_overrides_org_pack_case_key" UNIQUE("org_id","pack","case_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."eval_case_overrides" ADD CONSTRAINT "eval_case_overrides_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."eval_case_overrides" ADD CONSTRAINT "eval_case_overrides_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."eval_case_overrides" ADD CONSTRAINT "eval_case_overrides_updated_by_profiles_id_fk" FOREIGN KEY ("updated_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_eval_case_overrides_created_by" ON "app"."eval_case_overrides" USING btree ("created_by");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_eval_case_overrides_updated_by" ON "app"."eval_case_overrides" USING btree ("updated_by");
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'eval_case_overrides' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."eval_case_overrides" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
