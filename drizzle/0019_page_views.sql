-- Page view tracking for usage analytics.
-- Populated via client-side tracker component on each navigation.

CREATE TABLE IF NOT EXISTS "app"."page_views" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id"       uuid NOT NULL,
  "visited_path"  text NOT NULL,
  "dashboard_id"  uuid,
  "session_id"    text,
  "referrer"      text,
  "user_agent"    text,
  "created_at"    timestamp with time zone DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_page_views_user_created"
  ON "app"."page_views" ("user_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_page_views_visited_path_created"
  ON "app"."page_views" ("visited_path", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_page_views_created_at"
  ON "app"."page_views" ("created_at");

CREATE INDEX IF NOT EXISTS "idx_page_views_dashboard_id"
  ON "app"."page_views" ("dashboard_id")
  WHERE "dashboard_id" IS NOT NULL;