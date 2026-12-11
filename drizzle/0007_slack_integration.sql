-- =============================================================================
-- Slack Integration
-- =============================================================================

-- New table: maps Slack thread ts -> query.new session
CREATE TABLE IF NOT EXISTS "app"."slack_thread_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "scheduled_query_id" uuid NOT NULL REFERENCES "app"."scheduled_queries"("id") ON DELETE cascade,
  "slack_channel" text NOT NULL,
  "slack_thread_ts" text NOT NULL,
  "session_id" uuid NOT NULL REFERENCES "app"."sessions"("id") ON DELETE cascade,
  "created_at" timestamp with time zone DEFAULT now(),
  UNIQUE ("slack_channel", "slack_thread_ts")
);
CREATE INDEX IF NOT EXISTS "idx_slack_thread_sessions_thread" ON "app"."slack_thread_sessions" ("slack_channel", "slack_thread_ts");

-- Add Slack notification fields to scheduled_queries
ALTER TABLE "app"."scheduled_queries"
  ADD COLUMN IF NOT EXISTS "slack_channel" text,
  ADD COLUMN IF NOT EXISTS "slack_notify_always" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "slack_notify_on_threshold" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "slack_threading_enabled" boolean NOT NULL DEFAULT true;

-- Add slack_thread_ts to scheduled_query_runs (set when a message is posted to Slack)
ALTER TABLE "app"."scheduled_query_runs"
  ADD COLUMN IF NOT EXISTS "slack_thread_ts" text;
