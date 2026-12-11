-- What the one-time unbind of widgets off their org's connections (DAT-1711,
-- src/lib/dashboards/unbind-foreign-connections.ts) changed: one row per widget,
-- written in the same transaction as the change, holding the connection
-- reference each field (connection_id, the 'sql' data_source's connectionId)
-- held before and after. `scripts/unbind-foreign-widget-connections.ts --restore
-- --apply` puts them back. Connection ids only, never the widget's SQL. A new
-- table: older builds never read or write it. Kept apart from 0106_data_steps,
-- whose DDL stays identical to open PR #659's.
--
-- The org_isolation policy is the same as drizzle/0075_rls_policies.sql's and,
-- like those, inert until RLS is enabled on the table.
--
-- Safe to re-run: IF NOT EXISTS, and the constraint and policy are guarded.
CREATE TABLE IF NOT EXISTS "app"."widget_connection_unbinds" (
	"step" text NOT NULL,
	"org_id" uuid NOT NULL,
	"widget_id" uuid NOT NULL,
	"dashboard_id" uuid NOT NULL,
	"refused_connection_id" text NOT NULL,
	"stored_in" text[] NOT NULL,
	"previous_connection_id" text,
	"previous_source_connection_id" text,
	"unbound_connection_id" text,
	"unbound_source_connection_id" text,
	"unbound_at" timestamp with time zone DEFAULT now() NOT NULL,
	"restored_at" timestamp with time zone,
	CONSTRAINT "widget_connection_unbinds_org_id_step_widget_id_pk" PRIMARY KEY("org_id","step","widget_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."widget_connection_unbinds"
    ADD CONSTRAINT "widget_connection_unbinds_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'widget_connection_unbinds' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."widget_connection_unbinds" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
