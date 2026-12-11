CREATE TABLE IF NOT EXISTS "app"."scheduled_queries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"connection_id" uuid,
	"name" text NOT NULL,
	"description" text,
	"sql_query" text NOT NULL,
	"cron_expression" text NOT NULL,
	"schedule_label" text NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"threshold_metric" text NOT NULL,
	"threshold_column" text,
	"threshold_operator" text NOT NULL,
	"threshold_value" numeric(20, 6) NOT NULL,
	"alert_message" text,
	"notify_email" boolean DEFAULT false NOT NULL,
	"last_run_at" timestamp with time zone,
	"next_run_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app"."scheduled_query_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scheduled_query_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"result_row_count" integer,
	"result_snapshot" jsonb,
	"result_columns" text[],
	"threshold_evaluated" boolean DEFAULT false,
	"threshold_triggered" boolean DEFAULT false,
	"threshold_actual_value" numeric(20, 6),
	"error" text,
	"duration_ms" integer,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app"."notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"scheduled_query_id" uuid,
	"scheduled_query_run_id" uuid,
	"is_read" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_scheduled_queries_user_id" ON "app"."scheduled_queries" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_scheduled_queries_active_next_run" ON "app"."scheduled_queries" USING btree ("is_active", "next_run_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_scheduled_query_runs_query_id" ON "app"."scheduled_query_runs" USING btree ("scheduled_query_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_scheduled_query_runs_status" ON "app"."scheduled_query_runs" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notifications_user_id" ON "app"."notifications" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notifications_is_read" ON "app"."notifications" USING btree ("is_read");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notifications_created_at" ON "app"."notifications" USING btree ("created_at");
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."scheduled_queries" ADD CONSTRAINT "scheduled_queries_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."scheduled_queries" ADD CONSTRAINT "scheduled_queries_connection_id_snowflake_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "app"."snowflake_connections"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
-- Older hand-run migrations used shorter names for these three foreign keys,
-- while db:push used the generated names below. Drop the short form so both
-- database histories converge without duplicate constraints.
ALTER TABLE "app"."scheduled_query_runs" DROP CONSTRAINT IF EXISTS "scheduled_query_runs_scheduled_query_id_fk";
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."scheduled_query_runs" ADD CONSTRAINT "scheduled_query_runs_scheduled_query_id_scheduled_queries_id_fk" FOREIGN KEY ("scheduled_query_id") REFERENCES "app"."scheduled_queries"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."notifications" ADD CONSTRAINT "notifications_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE "app"."notifications" DROP CONSTRAINT IF EXISTS "notifications_scheduled_query_id_fk";
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."notifications" ADD CONSTRAINT "notifications_scheduled_query_id_scheduled_queries_id_fk" FOREIGN KEY ("scheduled_query_id") REFERENCES "app"."scheduled_queries"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE "app"."notifications" DROP CONSTRAINT IF EXISTS "notifications_scheduled_query_run_id_fk";
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."notifications" ADD CONSTRAINT "notifications_scheduled_query_run_id_scheduled_query_runs_id_fk" FOREIGN KEY ("scheduled_query_run_id") REFERENCES "app"."scheduled_query_runs"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
