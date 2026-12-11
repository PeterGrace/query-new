ALTER TABLE "app"."scheduled_queries"
  ADD COLUMN IF NOT EXISTS "slack_mention_user_ids" text[] NOT NULL DEFAULT '{}';
