-- migrate:per-statement
-- No personal rows or runs for a deleted account (DAT-1586), as drizzle/0095
-- did for grants and ownership: a request authenticated before the account's
-- deletion committed could write after it, and the tombstone kept a memory,
-- pin, theme, bookmark, request draft, page view, read marker or notification
-- the deletion had promised to delete, or started a run as it. The same check,
-- per table, waiting on the deletion's FOR UPDATE on the profile.
--
-- Refused (23503, refuse_deleted_profile_grant) where the account's own
-- request writes the row: memories, pins, deck themes, bookmarks, data-team
-- request drafts, and runs (a chat, MCP or Slack message admitted after the
-- deletion starts nothing; one admitted before is refused at its claim, in
-- src/lib/agent/zidane/run.ts). Skipped (the row is not written, the statement
-- goes on) where failing would fail something else: a page view or read marker
-- is a side effect of a GET-like request, and a notification is usually
-- someone else's request (a mention, a share), often one statement for several
-- recipients.
-- page_views.user_id has no foreign key, so its check is the only lock it takes.
--
-- One statement per table (see 0095). Safe to re-run: the function and each
-- trigger are created or replaced.
CREATE OR REPLACE FUNCTION "app"."skip_deleted_profile_row"() RETURNS trigger LANGUAGE plpgsql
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
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "agent_memories_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."agent_memories"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "session_pins_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."session_pins"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "deck_themes_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."deck_themes"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "dashboard_bookmarks_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."dashboard_bookmarks"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "data_team_request_drafts_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."data_team_request_drafts"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "runs_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."runs"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "page_views_skip_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."page_views"
  FOR EACH ROW EXECUTE FUNCTION "app"."skip_deleted_profile_row"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "session_reads_skip_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."session_reads"
  FOR EACH ROW EXECUTE FUNCTION "app"."skip_deleted_profile_row"('user_id');
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "notifications_skip_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."notifications"
  FOR EACH ROW EXECUTE FUNCTION "app"."skip_deleted_profile_row"('user_id');
