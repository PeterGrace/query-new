ALTER TABLE "app"."scheduled_queries"
  ADD COLUMN IF NOT EXISTS "threshold_enabled" boolean NOT NULL DEFAULT false;
