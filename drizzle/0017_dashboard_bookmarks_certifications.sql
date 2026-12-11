-- Dashboard bookmarks: per-user bookmark of any dashboard.
-- Dashboard certifications: admin-blessed dashboards with certified_by/certified_at columns.

-- Bookmarks join table
CREATE TABLE IF NOT EXISTS "app"."dashboard_bookmarks" (
  "user_id"       uuid NOT NULL REFERENCES "app"."profiles"("id") ON DELETE CASCADE,
  "dashboard_id"  uuid NOT NULL REFERENCES "app"."dashboards"("id") ON DELETE CASCADE,
  "created_at"    timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "dashboard_id")
);

CREATE INDEX IF NOT EXISTS "idx_dashboard_bookmarks_user_id"
  ON "app"."dashboard_bookmarks" ("user_id");

CREATE INDEX IF NOT EXISTS "idx_dashboard_bookmarks_dashboard_id"
  ON "app"."dashboard_bookmarks" ("dashboard_id");

-- Certification columns on dashboards
ALTER TABLE "app"."dashboards"
  ADD COLUMN IF NOT EXISTS "certified_by" uuid REFERENCES "app"."profiles"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "certified_at" timestamp with time zone;
