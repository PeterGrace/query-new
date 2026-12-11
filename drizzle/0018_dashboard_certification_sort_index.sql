-- Index to support sorting public dashboards by certification status then updated_at.
CREATE INDEX IF NOT EXISTS "idx_dashboards_public_certified_updated"
  ON "app"."dashboards" ("certified_at", "updated_at" DESC)
  WHERE "is_public" = true;
