-- Add an active_version_id pointer to dashboards. This is the "HEAD" —
-- which version's snapshot is currently live. Restoring just moves this
-- pointer; it doesn't create a restore-marker version anymore.

ALTER TABLE "app"."dashboards"
  ADD COLUMN IF NOT EXISTS "active_version_id" uuid
    REFERENCES "app"."dashboard_versions"("id") ON DELETE SET NULL;

-- Backfill: point each dashboard at its latest version.
UPDATE "app"."dashboards" d
   SET "active_version_id" = v.id
  FROM (
    SELECT DISTINCT ON (dashboard_id) id, dashboard_id
      FROM "app"."dashboard_versions"
     ORDER BY dashboard_id, version_number DESC
  ) v
 WHERE v.dashboard_id = d.id
   AND d.active_version_id IS NULL;
