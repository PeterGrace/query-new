-- migrate:per-statement
-- org_id on the root tables (DAT-1262, Project 11.2): rows whose org isn't
-- implied by a parent row, plus the child tables read without their parent
-- (dashboards, decks, runs, time_saved_estimates, message_feedback). Additive
-- and idempotent, like 0058.
--
-- Per statement (scripts/migrate.mjs): each statement commits on its own, so
-- it locks one app table at a time and can't deadlock with app transactions
-- that write several of these tables in any order; a lock timeout or deadlock
-- retries that statement. Each statement is also quick:
--   - ADD COLUMN with a constant default doesn't rewrite the table (Postgres 11+);
--     every existing row reads as SINGLE_ORG_ID, the org 0058 seeds.
--   - The foreign keys are NOT VALID: enforced for every new or changed row, but
--     existing rows (all SINGLE_ORG_ID) aren't scanned. Validate them later
--     (VALIDATE CONSTRAINT doesn't block writes).
--   - Only the labels index scans a table, and labels is small.
-- Builds that don't know about org_id keep working: their inserts get the
-- default, and labels_name_lower_key, which they rely on, stays.
ALTER TABLE "app"."agent_memories" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."api_tokens" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."audit_events" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."brand_assets" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."claude_calls" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."custom_fonts" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."dashboards" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."deck_themes" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."decks" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."labels" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."mcp_audit_log" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."message_feedback" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."notifications" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."org_config_drafts" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."page_views" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."scheduled_queries" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."sessions" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."time_saved_estimates" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."workflows" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."agent_memories"
    ADD CONSTRAINT "agent_memories_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."api_tokens"
    ADD CONSTRAINT "api_tokens_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."audit_events"
    ADD CONSTRAINT "audit_events_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."brand_assets"
    ADD CONSTRAINT "brand_assets_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."claude_calls"
    ADD CONSTRAINT "claude_calls_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."custom_fonts"
    ADD CONSTRAINT "custom_fonts_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."dashboards"
    ADD CONSTRAINT "dashboards_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."deck_themes"
    ADD CONSTRAINT "deck_themes_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."decks"
    ADD CONSTRAINT "decks_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."labels"
    ADD CONSTRAINT "labels_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."mcp_audit_log"
    ADD CONSTRAINT "mcp_audit_log_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."message_feedback"
    ADD CONSTRAINT "message_feedback_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."notifications"
    ADD CONSTRAINT "notifications_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."org_config_drafts"
    ADD CONSTRAINT "org_config_drafts_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."page_views"
    ADD CONSTRAINT "page_views_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."runs"
    ADD CONSTRAINT "runs_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."scheduled_queries"
    ADD CONSTRAINT "scheduled_queries_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."sessions"
    ADD CONSTRAINT "sessions_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."time_saved_estimates"
    ADD CONSTRAINT "time_saved_estimates_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."workflows"
    ADD CONSTRAINT "workflows_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "labels_org_name_lower_key" ON "app"."labels" USING btree ("org_id",lower("name"));
