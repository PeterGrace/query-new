ALTER TABLE "app"."dashboards"
ADD COLUMN IF NOT EXISTS "filter_definitions" jsonb NOT NULL DEFAULT '[]'::jsonb;
