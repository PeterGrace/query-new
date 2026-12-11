-- One check per existing scheduled query (DAT-1284), in the job's org, copied
-- from the job's own columns, which keep mirroring check #1.
--
-- Safe to re-run: a job that already has a check is skipped.
-- org-scope: copies every org's job onto its own check #1.
INSERT INTO "app"."scheduled_query_checks"
  (scheduled_query_id, org_id, label, position, sql_query, threshold_enabled, threshold_metric, threshold_column,
   threshold_operator, threshold_value, alert_message, cron_expression, schedule_label, timezone,
   last_run_at, next_run_at)
SELECT q.id, q.org_id, 'Check 1', 0, q.sql_query, q.threshold_enabled, q.threshold_metric, q.threshold_column,
       q.threshold_operator, q.threshold_value, q.alert_message, q.cron_expression, q.schedule_label, q.timezone,
       q.last_run_at, q.next_run_at
FROM "app"."scheduled_queries" q
WHERE NOT EXISTS (SELECT 1 FROM "app"."scheduled_query_checks" c WHERE c.scheduled_query_id = q.id);
