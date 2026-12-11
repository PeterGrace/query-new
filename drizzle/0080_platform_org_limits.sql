-- Per-org limit overrides set by platform admins (DAT-1427), kept out of the
-- org config so an org's own admins can't change them
-- (src/lib/platform/limits.ts). A new table: older builds never read it.
--
-- The org_isolation policy is the same as drizzle/0075_rls_policies.sql's and,
-- like those, inert until RLS is enabled on the table. The app reads it inside
-- runWithOrg(orgId), and across orgs only through runCrossOrg (the platform
-- console).
--
-- Safe to re-run: IF NOT EXISTS, and the constraint and policy are guarded.
CREATE TABLE IF NOT EXISTS "app"."platform_org_limits" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"limits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."platform_org_limits" ADD CONSTRAINT "platform_org_limits_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'platform_org_limits' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."platform_org_limits" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
