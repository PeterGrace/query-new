-- migrate:per-statement
-- org_id-leading indexes for the org-scoped queries on the large tables
-- (DAT-1373, Project 11.3). Chosen from EXPLAIN on a seeded multi-org copy:
-- runs (usage pages by created_at, reliability by completed_at), claude_calls
-- (spend and reliability), page_views (viewer trend), mcp_audit_log (MCP
-- trends) and sessions (the session list). audit_events has no reader yet; its
-- index comes with the audit page (DAT-1270).
--
-- CONCURRENTLY, so building them never blocks reads or writes: the migrator
-- runs these statements outside a transaction and drops an INVALID leftover
-- from an interrupted build before retrying (scripts/migrate.mjs).
-- Idempotent: IF NOT EXISTS.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_claude_calls_org_created" ON "app"."claude_calls" USING btree ("org_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_mcp_audit_org_created" ON "app"."mcp_audit_log" USING btree ("org_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_page_views_org_created" ON "app"."page_views" USING btree ("org_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_runs_org_created" ON "app"."runs" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_runs_org_completed" ON "app"."runs" USING btree ("org_id","completed_at");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_sessions_org_updated" ON "app"."sessions" USING btree ("org_id","updated_at");
