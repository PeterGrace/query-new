-- Dashboard version history: append-only snapshots of dashboard state.
-- Populated at end of each agent turn that modified the dashboard, plus a
-- baseline on dashboard create/duplicate. Used to power rollback.

CREATE TABLE IF NOT EXISTS "app"."dashboard_versions" (
  "id"                        uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "dashboard_id"              uuid NOT NULL REFERENCES "app"."dashboards"("id") ON DELETE CASCADE,
  "version_number"            integer NOT NULL,
  "created_at"                timestamp with time zone NOT NULL DEFAULT now(),
  "snapshot"                  jsonb NOT NULL,
  "author_kind"               text NOT NULL,
  "author_user_id"            uuid REFERENCES "app"."profiles"("id") ON DELETE SET NULL,
  "run_id"                    uuid REFERENCES "app"."runs"("id") ON DELETE SET NULL,
  "trigger_message_id"        uuid REFERENCES "app"."messages"("id") ON DELETE SET NULL,
  "change_summary"            text,
  "restored_from_version_id"  uuid,
  "thumbnail"                 text
);

CREATE UNIQUE INDEX IF NOT EXISTS "dashboard_versions_dashboard_version_key"
  ON "app"."dashboard_versions" ("dashboard_id", "version_number");

CREATE INDEX IF NOT EXISTS "idx_dashboard_versions_dashboard_created"
  ON "app"."dashboard_versions" ("dashboard_id", "created_at" DESC);

-- Backfill a v1 baseline for every existing dashboard so every dashboard has a
-- valid "restore to start" target from day one.
INSERT INTO "app"."dashboard_versions"
  (dashboard_id, version_number, snapshot, author_kind, author_user_id, change_summary, thumbnail)
SELECT
  d.id,
  1,
  jsonb_build_object(
    'schema_version', 1,
    'dashboard', jsonb_build_object(
      'title', d.title,
      'description', d.description,
      'layout_config', d.layout_config,
      'filter_definitions', d.filter_definitions,
      'filter_values', d.filter_values,
      'thumbnail', d.thumbnail,
      'connection_id', d.connection_id
    ),
    'widgets', COALESCE(
      (SELECT jsonb_agg(to_jsonb(w) ORDER BY w.sort_order)
       FROM "app"."dashboard_widgets" w
       WHERE w.dashboard_id = d.id),
      '[]'::jsonb
    )
  ),
  'baseline',
  d.user_id,
  'Initial baseline (backfilled)',
  d.thumbnail
FROM "app"."dashboards" d
ON CONFLICT ("dashboard_id", "version_number") DO NOTHING;
