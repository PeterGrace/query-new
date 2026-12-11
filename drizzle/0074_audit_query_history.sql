-- migrate:per-statement
-- Audit log and warehouse query history for Settings → Admin (DAT-1270).
--
-- warehouse_query_log: one row per user-meaningful warehouse query, with the
-- SQL text (org admins only, capped at 64 KB:
-- sql_truncated marks a cut one). New and empty, so its foreign keys sit in
-- the CREATE TABLE: one statement, safe to re-run.
--
-- Indexes for the admin lists, an org's rows newest first with keyset paging on
-- (created_at, id). Ascending on purpose: scanned backward they give
-- ORDER BY created_at DESC, id DESC (NULLS FIRST, Postgres' default for DESC),
-- which a DESC NULLS LAST index can't, and they take the (created_at, id) < (...)
-- row comparison as an index condition. Built CONCURRENTLY, so audit_events' build never blocks
-- writes; the migrator runs these outside a transaction and drops an INVALID
-- leftover from an interrupted build before retrying (scripts/migrate.mjs).
-- Idempotent: IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS "app"."warehouse_query_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"user_id" uuid,
	"acting_user_id" uuid,
	"purpose" text NOT NULL,
	"session_id" uuid,
	"run_id" uuid,
	"dashboard_id" uuid,
	"scheduled_query_id" uuid,
	"workflow_id" uuid,
	"sql_text" text NOT NULL,
	"sql_truncated" boolean DEFAULT false NOT NULL,
	"sql_digest" text NOT NULL,
	"row_count" integer,
	"duration_ms" integer NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warehouse_query_log_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action,
	CONSTRAINT "warehouse_query_log_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "warehouse_query_log_acting_user_id_profiles_id_fk" FOREIGN KEY ("acting_user_id") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
-- A preview database that ran this PR's first version of the migration has the
-- table without acting_user_id and sql_truncated (and its foreign key), which
-- IF NOT EXISTS above leaves as is; previews share one database and a renumber
-- re-runs the migration under its new journal `when` (DAT-1419). These bring
-- such a table to the shape above; on any other database they do nothing.
ALTER TABLE "app"."warehouse_query_log" ADD COLUMN IF NOT EXISTS "acting_user_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."warehouse_query_log" ADD COLUMN IF NOT EXISTS "sql_truncated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."warehouse_query_log" ADD CONSTRAINT "warehouse_query_log_acting_user_id_profiles_id_fk" FOREIGN KEY ("acting_user_id") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_warehouse_query_log_org_created" ON "app"."warehouse_query_log" USING btree ("org_id","created_at","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_warehouse_query_log_org_user_created" ON "app"."warehouse_query_log" USING btree ("org_id","user_id","created_at","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_audit_events_org_created" ON "app"."audit_events" USING btree ("org_id","created_at","id");
