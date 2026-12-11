ALTER TABLE "app"."scheduled_queries" ADD COLUMN "report_sql_query" text;--> statement-breakpoint
ALTER TABLE "app"."scheduled_query_runs" ADD COLUMN "report_sql" text;--> statement-breakpoint
ALTER TABLE "app"."scheduled_query_runs" ADD COLUMN "check_result_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "app"."scheduled_query_runs" ADD COLUMN "check_result_columns" text[];--> statement-breakpoint
ALTER TABLE "app"."scheduled_query_runs" ADD COLUMN "check_result_row_count" integer;