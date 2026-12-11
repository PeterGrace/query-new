-- Audit log of "share" / "ask data team" actions from the chat UI. Backs
-- /api/share-events (POST), which inserts a row then optionally posts to Slack.
-- Defined in schema.ts (share_events block) but no migration was generated, so
-- the table was missing from the database: the un-try/caught db.insert threw,
-- the route 500'd with a non-JSON body, and the client's res.json() failed with
-- "The string did not match the expected pattern." surfaced via the error toast.
CREATE TABLE IF NOT EXISTS "app"."share_events" (
  "id"                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id"              uuid NOT NULL REFERENCES "app"."profiles"("id") ON DELETE CASCADE,
  "session_id"           uuid NOT NULL REFERENCES "app"."sessions"("id") ON DELETE CASCADE,
  "message_id"           uuid REFERENCES "app"."messages"("id") ON DELETE SET NULL,
  "type"                 text NOT NULL,
  "destination"          text NOT NULL,
  "slack_channel_id"     text,
  "slack_channel_name"   text,
  "note"                 text,
  "created_at"           timestamp with time zone DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_share_events_session"
  ON "app"."share_events" ("session_id");

CREATE INDEX IF NOT EXISTS "idx_share_events_user_created"
  ON "app"."share_events" ("user_id", "created_at" DESC);
