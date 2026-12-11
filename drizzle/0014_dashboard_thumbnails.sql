ALTER TABLE "app"."dashboards"
ADD COLUMN IF NOT EXISTS "thumbnail" text;

CREATE INDEX IF NOT EXISTS "idx_dashboards_public_updated_at"
  ON "app"."dashboards" ("updated_at" DESC)
  WHERE "is_public" = true;
