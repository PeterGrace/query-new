-- Per-org daily totals of the query history the retention purge deletes
-- (DAT-1429), so the monthly warehouse budget still counts a purged day. The
-- purge moves rows here in the statement that deletes them
-- (src/lib/scheduler/retention-purge.ts). A new table: older builds never read
-- or write it, and nothing here changes warehouse_query_log.
--
-- The org_isolation policy is the same as drizzle/0075_rls_policies.sql's and,
-- like those, inert until RLS is enabled on the table. The app reads and writes
-- this table only inside runWithOrg(orgId).
--
-- Safe to re-run: IF NOT EXISTS, and the constraint and policy are guarded.
CREATE TABLE IF NOT EXISTS "app"."warehouse_query_daily_usage" (
	"org_id" uuid NOT NULL,
	"day" date NOT NULL,
	"query_count" integer NOT NULL,
	"duration_ms" bigint NOT NULL,
	CONSTRAINT "warehouse_query_daily_usage_org_id_day_pk" PRIMARY KEY("org_id","day")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."warehouse_query_daily_usage" ADD CONSTRAINT "warehouse_query_daily_usage_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'warehouse_query_daily_usage' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."warehouse_query_daily_usage" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
