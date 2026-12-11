-- A report run keeps the check query and threshold rule it ran with (DAT-1280),
-- so a Slack thread reply and a late recovery post describe the check that
-- tripped, not the item's current settings. Null for non-report runs and for
-- runs before this. Idempotent, as the shared preview DB may have run it.
ALTER TABLE "app"."scheduled_query_runs" ADD COLUMN IF NOT EXISTS "check_sql" text;--> statement-breakpoint
ALTER TABLE "app"."scheduled_query_runs" ADD COLUMN IF NOT EXISTS "threshold_metric" text;--> statement-breakpoint
ALTER TABLE "app"."scheduled_query_runs" ADD COLUMN IF NOT EXISTS "threshold_column" text;--> statement-breakpoint
ALTER TABLE "app"."scheduled_query_runs" ADD COLUMN IF NOT EXISTS "threshold_operator" text;--> statement-breakpoint
ALTER TABLE "app"."scheduled_query_runs" ADD COLUMN IF NOT EXISTS "threshold_value" numeric(20, 6);
