-- One-time data steps the app runs at startup (DAT-1711): one row per step
-- name, written in the step's own transaction, so it exists only once the
-- step's writes committed. The first unbinds dashboard widgets stored on a
-- connection id their org has no enabled connection for
-- (src/lib/dashboards/unbind-foreign-connections.ts). A new table: older builds
-- never read it. The same DDL as open PR #659's 0106_data_steps, so whichever
-- merges second runs a no-op here.
--
-- Deployment-level, no org_id: its policy admits only cross-org work
-- (app.org_bypass, runCrossOrg in src/lib/db/org-context.ts), as
-- pending_audit_rewrites' (drizzle/0084). Inert until RLS is enabled on the table.
--
-- Safe to re-run: IF NOT EXISTS, and the policy is guarded.
CREATE TABLE IF NOT EXISTS "app"."data_steps" (
	"name" text PRIMARY KEY NOT NULL,
	"result" jsonb NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'data_steps' AND policyname = 'cross_org_only') THEN
    CREATE POLICY "cross_org_only" ON "app"."data_steps" AS PERMISSIVE FOR ALL
      USING (current_setting('app.org_bypass', true) = 'on')
      WITH CHECK (current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
