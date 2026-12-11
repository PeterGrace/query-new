-- Per-user thumbs up/down feedback on assistant messages. Backs the admin-only
-- MessageFeedback UI (src/components/chat/MessageFeedback.tsx) via
-- /api/message-feedback. The table was defined in schema.ts (see the
-- message_feedback block) but no migration was ever generated, so it was missing
-- from the database — POST inserts failed and the comment box flashed open then
-- closed as the optimistic update rolled back. One row per (message, user);
-- message_id nulls out if the message is deleted so the rating history survives.
CREATE TABLE IF NOT EXISTS "app"."message_feedback" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id"     uuid NOT NULL REFERENCES "app"."profiles"("id") ON DELETE CASCADE,
  "session_id"  uuid NOT NULL REFERENCES "app"."sessions"("id") ON DELETE CASCADE,
  "message_id"  uuid REFERENCES "app"."messages"("id") ON DELETE SET NULL,
  "rating"      text NOT NULL,
  "comment"     text,
  "created_at"  timestamp with time zone DEFAULT now(),
  "updated_at"  timestamp with time zone DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_message_feedback_unique"
  ON "app"."message_feedback" ("message_id", "user_id");

CREATE INDEX IF NOT EXISTS "idx_message_feedback_session"
  ON "app"."message_feedback" ("session_id");

CREATE INDEX IF NOT EXISTS "idx_message_feedback_message"
  ON "app"."message_feedback" ("message_id");
