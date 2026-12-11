-- migrate:per-statement
-- No access or content for a deleted account (DAT-1584). Account deletion keeps
-- the profile as a tombstone (deleted_at set), so the foreign keys to it still
-- hold: a request authenticated before the deletion committed could write after
-- it, joining a chat, creating a workflow, dashboard, deck, session, label,
-- schedule or API token it owns, or accepting an invite, and the tombstone got
-- the grant. A trigger per table that grants or owns, so every writer is
-- covered (routes, agent tools, MCP, Slack) and any later one too: before the
-- row is written it locks the profile FOR KEY SHARE where deleted_at IS NULL,
-- and refuses the row (23503) when there is none. The foreign key's own check
-- takes the same lock, so this adds a primary-key lookup, not a new wait.
-- Account deletion locks the profile FOR UPDATE first, so a write either
-- commits before it and is reassigned or deleted with the rest, or waits for it
-- and is refused. Only for the profile the row grants to or is owned by
-- (invited_by, certified_by and the like are history, kept as the
-- pseudonymous author). An UPDATE of that column is checked too: content
-- reassigned or transferred to someone being deleted.
--
-- One statement per table, under the migrator's lock_timeout and retry: one
-- transaction locking every table would hold sessions' lock while waiting for
-- dashboards', and the dashboard PATCH writes them in the other order.
-- Safe to re-run: the function and each trigger are created or replaced.
CREATE OR REPLACE FUNCTION "app"."refuse_deleted_profile_grant"() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  profile_id uuid;
BEGIN
  EXECUTE format('SELECT ($1).%I', TG_ARGV[0]) INTO profile_id USING NEW;
  IF profile_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM "app"."profiles" WHERE "id" = profile_id AND "deleted_at" IS NULL FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile % is deleted', profile_id
      USING ERRCODE = 'foreign_key_violation', TABLE = TG_TABLE_NAME, COLUMN = TG_ARGV[0];
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "org_memberships_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "profile_id" ON "app"."org_memberships"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('profile_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "sessions_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."sessions"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "session_members_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."session_members"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "workflows_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."workflows"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "workflow_members_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."workflow_members"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "dashboards_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."dashboards"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "decks_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."decks"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "deck_shares_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."deck_shares"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "scheduled_queries_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."scheduled_queries"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "labels_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "owner_user_id" ON "app"."labels"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('owner_user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "api_tokens_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."api_tokens"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
