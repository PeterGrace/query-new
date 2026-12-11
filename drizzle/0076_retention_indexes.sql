-- migrate:per-statement
-- Indexes for the admin log filters and profile deletes (DAT-1401, follow-ups
-- from the DAT-1270 review). Without them the audit log's actor / action
-- filters and query history's purpose filter fall back to a Parallel Seq Scan
-- plus Sort. Same shape as the unfiltered list indexes: (org_id, <filter>,
-- created_at, id), scanned backward for ORDER BY created_at DESC, id DESC with
-- the keyset row comparison as an index condition.
--
-- warehouse_query_log.user_id / acting_user_id are ON DELETE SET NULL; the
-- org-leading (org_id, user_id, ...) index can't serve the FK's
-- `WHERE $1 = user_id`, so a profile delete scanned the whole log. Partial
-- (IS NOT NULL): system rows have no user, and acting_user_id is rarely set.
--
-- The retention purge (src/lib/scheduler/retention-purge.ts) uses the existing
-- (org_id, created_at, id) indexes from 0069.
--
-- CONCURRENTLY, so building them never blocks writes to these tables: the
-- migrator runs these statements outside a transaction and drops an INVALID
-- leftover from an interrupted build before retrying (scripts/migrate.mjs).
-- Idempotent: IF NOT EXISTS.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_audit_events_org_actor_created" ON "app"."audit_events" USING btree ("org_id","actor_email","created_at","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_audit_events_org_action_created" ON "app"."audit_events" USING btree ("org_id","action","created_at","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_warehouse_query_log_org_purpose_created" ON "app"."warehouse_query_log" USING btree ("org_id","purpose","created_at","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_warehouse_query_log_user" ON "app"."warehouse_query_log" USING btree ("user_id") WHERE user_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_warehouse_query_log_acting_user" ON "app"."warehouse_query_log" USING btree ("acting_user_id") WHERE acting_user_id IS NOT NULL;
