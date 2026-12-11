-- Per-connection state that isn't config (DAT-1613, W.6): the last "Test
-- connection", the last schema refresh and health, one row per org and
-- connection id (src/lib/warehouse/connection-state.ts). A new table: older
-- builds never read or write it.
--
-- The org_isolation policy is the same as drizzle/0075_rls_policies.sql's and,
-- like those, inert until RLS is enabled on the table.
--
-- Safe to re-run: IF NOT EXISTS, and the constraint and policy are guarded.
CREATE TABLE IF NOT EXISTS "app"."connection_state" (
	"org_id" uuid NOT NULL,
	"connection_id" text NOT NULL,
	"last_test_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_latency_ms" integer,
	"last_test_error" text,
	"last_schema_refresh_at" timestamp with time zone,
	"last_schema_refresh_ok" boolean,
	"last_schema_refresh_error" text,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"failing_since" timestamp with time zone,
	"last_query_ok_at" timestamp with time zone,
	"last_query_error_at" timestamp with time zone,
	"last_query_error" text,
	"failure_notified_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connection_state_org_id_connection_id_pk" PRIMARY KEY("org_id","connection_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."connection_state"
    ADD CONSTRAINT "connection_state_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'connection_state' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."connection_state" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
