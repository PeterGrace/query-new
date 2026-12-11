-- migrate:per-statement
-- Saved SQL remembers its connection (DAT-1558, W.8): artifacts, dashboard
-- widgets, scheduled queries and their runs record the org connection their
-- SQL runs on, and every replay resolves that connection by id. Null means the
-- org's default connection: what rows an older build writes resolve to, as
-- they did before.
--
-- The backfill sets the rows that hold SQL to 'warehouse', the id the legacy
-- warehouse section is read as (LEGACY_WAREHOUSE_CONNECTION_ID, W.6), so they
-- keep running on it after a second connection is added.
--
-- Per-statement: each ADD COLUMN's ACCESS EXCLUSIVE lock is released before the
-- backfills, and each backfill is its own transaction, so one table's update
-- never holds another's locks. The updates take row locks only (reads go on).
--
-- Safe to re-run: IF NOT EXISTS, and each backfill skips rows already set.
ALTER TABLE "app"."artifacts" ADD COLUMN IF NOT EXISTS "connection_id" text;
--> statement-breakpoint
ALTER TABLE "app"."dashboard_widgets" ADD COLUMN IF NOT EXISTS "connection_id" text;
--> statement-breakpoint
ALTER TABLE "app"."scheduled_queries" ADD COLUMN IF NOT EXISTS "connection_id" text;
--> statement-breakpoint
ALTER TABLE "app"."scheduled_query_runs" ADD COLUMN IF NOT EXISTS "connection_id" text;
--> statement-breakpoint
-- Chart and table artifacts with the SQL behind their rows.
UPDATE "app"."artifacts"
SET "connection_id" = 'warehouse'
WHERE "connection_id" IS NULL
  AND "query" IS NOT NULL;
--> statement-breakpoint
-- Widgets with any SQL a refresh runs (widgetHasSql): the legacy query columns
-- (unless a data_source wins over them), a 'snowflake' data_source, a grain's
-- query or the aggregate's.
UPDATE "app"."dashboard_widgets"
SET "connection_id" = 'warehouse'
WHERE "connection_id" IS NULL
  AND (
    ("query" IS NOT NULL AND "data_source" IS NULL)
    OR "data_source"->>'kind' = 'snowflake'
    OR jsonb_path_exists("config", '$.granularity.options[*].query')
    OR "config"->'aggregate'->>'query' IS NOT NULL
  );
--> statement-breakpoint
UPDATE "app"."scheduled_queries"
SET "connection_id" = 'warehouse'
WHERE "connection_id" IS NULL;
--> statement-breakpoint
UPDATE "app"."scheduled_query_runs"
SET "connection_id" = 'warehouse'
WHERE "connection_id" IS NULL;
