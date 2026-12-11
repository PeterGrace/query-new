-- Replace single slack_channel with slack_channels array
ALTER TABLE "app"."scheduled_queries"
  DROP COLUMN IF EXISTS "slack_channel",
  ADD COLUMN IF NOT EXISTS "slack_channels" text[] NOT NULL DEFAULT '{}';
