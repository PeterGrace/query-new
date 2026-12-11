-- Workflow app queries remember their connection (DAT-1626, W.8): each
-- workflows.app_queries[name] entry records the org connection it was
-- test-run on (connectionId), and the app bridge
-- (api/workflows/[id]/app/query) runs it there. An entry without one, as an
-- older build writes it, runs on the org's default connection as before.
--
-- The backfill sets the entries that hold SQL to 'warehouse', the id the
-- legacy warehouse section is read as (LEGACY_WAREHOUSE_CONNECTION_ID, W.6),
-- so they keep running on it after a second connection is added. Only in orgs
-- whose latest org.yaml has no `connections` section: there 'warehouse' is the
-- default by construction. Where a `connections` section exists its default may
-- be another id, so entries stay unset and keep running on the default, as
-- before. The match is textual and errs toward leaving entries unset. The
-- entries are jsonb: no DDL, row locks only.
--
-- Safe to re-run: an entry that has a connectionId is left as it is, and a
-- workflow without such an entry is not written.
UPDATE "app"."workflows" AS w
SET "app_queries" = (
  SELECT jsonb_object_agg(
    q.key,
    CASE
      WHEN jsonb_typeof(q.value) = 'object'
        AND NOT q.value ? 'connectionId'
        AND btrim(COALESCE(q.value->>'sql', '')) <> ''
      THEN q.value || '{"connectionId": "warehouse"}'::jsonb
      ELSE q.value
    END
  )
  FROM jsonb_each(w."app_queries") AS q
)
WHERE jsonb_typeof(w."app_queries") = 'object'
  AND COALESCE((
    SELECT v."org_yaml"
    FROM "app"."org_config_versions" AS v
    WHERE v."org_id" = w."org_id"
    ORDER BY v."version" DESC
    LIMIT 1
  ), '') !~ 'connections[''"]?[[:space:]]*:'
  AND EXISTS (
    SELECT 1
    FROM jsonb_each(w."app_queries") AS q
    WHERE jsonb_typeof(q.value) = 'object'
      AND NOT q.value ? 'connectionId'
      AND btrim(COALESCE(q.value->>'sql', '')) <> ''
  );
