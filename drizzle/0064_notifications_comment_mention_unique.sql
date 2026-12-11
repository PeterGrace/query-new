-- One comment_mention notification per person per comment (DAT-1346): the
-- notifier inserts with ON CONFLICT DO NOTHING, so two overlapping edits that
-- add the same mention can't both notify. A separate migration from 0063
-- because the shared preview DB has already run it and would skip an edit
-- to it. Duplicates left by that race are removed first, or the index can't
-- be built. The row kept is one the person has read, if any, so a read mention
-- doesn't come back as unread; then the oldest (ids are random, so they only
-- break ties). Idempotent.
DELETE FROM "app"."notifications"
WHERE "id" IN (
  SELECT "id" FROM (
    SELECT "id", row_number() OVER (
      PARTITION BY "comment_id", "user_id"
      ORDER BY "is_read" DESC, "created_at" ASC NULLS LAST, "id" ASC
    ) AS "rank"
    FROM "app"."notifications"
    WHERE "type" = 'comment_mention' AND "comment_id" IS NOT NULL
  ) AS "ranked"
  WHERE "rank" > 1
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_notifications_comment_mention" ON "app"."notifications" USING btree ("comment_id","user_id") WHERE "app"."notifications"."type" = 'comment_mention';
