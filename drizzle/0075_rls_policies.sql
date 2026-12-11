-- migrate:per-statement
-- Row-level security policies on the 24 root tables with org_id (DAT-1375),
-- the backstop behind the org-scope guard test (src/lib/orgs/org-scope.test.ts):
-- a query that skips its org filter reads and writes only the org set on its
-- transaction.
--
-- SHADOW: this creates the policies but does NOT enable row-level security on
-- any table. A policy on a table without ENABLE ROW LEVEL SECURITY is inert, so
-- nothing changes for any deployment. The RLS test suite
-- (src/lib/db/rls-enforce.test.ts) enables and forces RLS in its own database and
-- runs the app as a non-owner role with DB_RLS=enforce; turning it on for real
-- is a later, separate decision (the table owner bypasses RLS unless FORCE).
--
-- The policy: a row is visible, and may be written, when its org_id is the
-- transaction's app.org_id (set with set_config(..., true) by src/lib/db/rls.ts),
-- or when app.org_bypass is 'on' (runCrossOrg in src/lib/db/org-context.ts, for
-- the deliberate cross-org sweeps). Neither set denies everything: under
-- enforcement an unscoped query must fail closed, not open. NULLIF because a
-- custom setting reads back as '' once a transaction that set it has ended.
--
-- Not covered: org_memberships, org_domains, org_invites, org_config_versions
-- and org_secrets. They hold org administration rather than org content and
-- are read before a request's org is known (resolving it, the org switcher,
-- invite and domain matching at sign-in).
--
-- One statement per table, so each takes its table's lock alone under the
-- migrator's lock_timeout and retry. Idempotent: skipped when the policy exists.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'agent_memories' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."agent_memories" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'api_tokens' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."api_tokens" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'audit_events' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."audit_events" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'brand_assets' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."brand_assets" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'claude_calls' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."claude_calls" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'custom_fonts' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."custom_fonts" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'dashboards' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."dashboards" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'deck_themes' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."deck_themes" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'decks' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."decks" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'labels' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."labels" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'mcp_audit_log' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."mcp_audit_log" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'message_feedback' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."message_feedback" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'notifications' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."notifications" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'org_config_drafts' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."org_config_drafts" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'org_config_proposals' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."org_config_proposals" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'page_views' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."page_views" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'runs' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."runs" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'scheduled_queries' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."scheduled_queries" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'session_plans' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."session_plans" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'session_reads' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."session_reads" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'sessions' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."sessions" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'time_saved_estimates' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."time_saved_estimates" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'warehouse_query_log' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."warehouse_query_log" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'workflows' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."workflows" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
