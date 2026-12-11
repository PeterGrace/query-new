ALTER TABLE "app"."scheduled_queries" ADD COLUMN IF NOT EXISTS "slack_include_data" boolean NOT NULL DEFAULT true;
ALTER TABLE "app"."scheduled_queries" ADD COLUMN IF NOT EXISTS "analysis_instructions" text;
