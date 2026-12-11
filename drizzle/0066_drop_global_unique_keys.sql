-- migrate:per-statement
-- Drop the per-user and global unique keys that 0059/0060 replaced with per-org
-- ones (DAT-1374, Project 11.3). While they existed, two orgs couldn't each have
-- a label "Revenue", the same memory path or theme name for one user, or a
-- running draft at the same time.
--
-- No build names these keys in an ON CONFLICT target, and org_id is NOT NULL
-- with the single-org default, so the per-org keys (labels_org_name_lower_key,
-- agent_memories_user_org_path_key, deck_themes_user_org_name_key,
-- org_config_drafts_one_running_per_org) still catch a duplicate within an org.
-- Builds from before org scoping (DAT-1364, 2026-11-09) change memories by
-- (user_id, path) and find labels by name alone, so none may still run against
-- the database this applies to. Per statement (scripts/migrate.mjs): each drop
-- commits on its own and locks one small table. Idempotent: IF EXISTS.
ALTER TABLE "app"."agent_memories" DROP CONSTRAINT IF EXISTS "agent_memories_user_path_key";--> statement-breakpoint
ALTER TABLE "app"."deck_themes" DROP CONSTRAINT IF EXISTS "deck_themes_user_name_key";--> statement-breakpoint
DROP INDEX IF EXISTS "app"."labels_name_lower_key";--> statement-breakpoint
DROP INDEX IF EXISTS "app"."org_config_drafts_one_running";
