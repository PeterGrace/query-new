ALTER TABLE "app"."scheduled_queries" ADD COLUMN IF NOT EXISTS "slack_attach_csv" boolean NOT NULL DEFAULT false;
