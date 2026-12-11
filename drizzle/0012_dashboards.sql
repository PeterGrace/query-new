-- Create dashboards table
CREATE TABLE IF NOT EXISTS "app"."dashboards" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "app"."profiles"("id") ON DELETE CASCADE,
  "session_id" uuid NOT NULL REFERENCES "app"."sessions"("id") ON DELETE CASCADE,
  "connection_id" uuid REFERENCES "app"."snowflake_connections"("id") ON DELETE SET NULL,
  "title" text NOT NULL,
  "description" text,
  "layout_config" jsonb NOT NULL DEFAULT '{"columns": 12, "rowHeight": 80}',
  "filter_values" jsonb NOT NULL DEFAULT '{}',
  "is_public" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_dashboards_user_id" ON "app"."dashboards" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_dashboards_session_id" ON "app"."dashboards" ("session_id");

-- Create dashboard_widgets table
CREATE TABLE IF NOT EXISTS "app"."dashboard_widgets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "dashboard_id" uuid NOT NULL REFERENCES "app"."dashboards"("id") ON DELETE CASCADE,
  "type" text NOT NULL,
  "title" text,
  "config" jsonb NOT NULL,
  "position" jsonb NOT NULL,
  "dataset_id" uuid,
  "query" text,
  "query_params" jsonb,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_dashboard_widgets_dashboard_id" ON "app"."dashboard_widgets" ("dashboard_id");
