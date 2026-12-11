-- migrate:per-statement
-- Per-org unique keys and validated org foreign keys (DAT-1367, Project 11.3e).
-- Per statement (scripts/migrate.mjs): each statement commits on its own and
-- locks one table. Idempotent: the indexes use IF NOT EXISTS, and validating an
-- already valid constraint is a no-op.
--
-- The per-org keys sit next to the per-user/global ones, which stay while
-- builds on the shared database rely on them (their onConflict targets and
-- race fallbacks); dropping those is a later migration, before a second org
-- can exist. These tables are small, so a plain CREATE INDEX is fine here.
CREATE UNIQUE INDEX IF NOT EXISTS "agent_memories_user_org_path_key" ON "app"."agent_memories" USING btree ("user_id","org_id","path");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "deck_themes_user_org_name_key" ON "app"."deck_themes" USING btree ("user_id","org_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "org_config_drafts_one_running_per_org" ON "app"."org_config_drafts" USING btree ("org_id","status") WHERE status = 'running';--> statement-breakpoint
-- The org foreign keys 0059 added NOT VALID. VALIDATE scans each table but
-- takes only a SHARE UPDATE EXCLUSIVE lock, so reads and writes go on.
ALTER TABLE "app"."agent_memories" VALIDATE CONSTRAINT "agent_memories_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."api_tokens" VALIDATE CONSTRAINT "api_tokens_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."audit_events" VALIDATE CONSTRAINT "audit_events_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."brand_assets" VALIDATE CONSTRAINT "brand_assets_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."claude_calls" VALIDATE CONSTRAINT "claude_calls_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."custom_fonts" VALIDATE CONSTRAINT "custom_fonts_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."dashboards" VALIDATE CONSTRAINT "dashboards_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."deck_themes" VALIDATE CONSTRAINT "deck_themes_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."decks" VALIDATE CONSTRAINT "decks_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."labels" VALIDATE CONSTRAINT "labels_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."mcp_audit_log" VALIDATE CONSTRAINT "mcp_audit_log_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."message_feedback" VALIDATE CONSTRAINT "message_feedback_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."notifications" VALIDATE CONSTRAINT "notifications_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."org_config_drafts" VALIDATE CONSTRAINT "org_config_drafts_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."page_views" VALIDATE CONSTRAINT "page_views_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."runs" VALIDATE CONSTRAINT "runs_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."scheduled_queries" VALIDATE CONSTRAINT "scheduled_queries_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."sessions" VALIDATE CONSTRAINT "sessions_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."time_saved_estimates" VALIDATE CONSTRAINT "time_saved_estimates_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "app"."workflows" VALIDATE CONSTRAINT "workflows_org_id_organizations_id_fk";
