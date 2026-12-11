-- At most one draft runs at a time: the partial unique index makes a second
-- concurrent start fail on insert.
CREATE TABLE IF NOT EXISTS "app"."org_config_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"progress" text,
	"base_version" integer,
	"files" jsonb,
	"annotations" jsonb,
	"metadata" jsonb,
	"error" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "org_config_drafts_one_running" ON "app"."org_config_drafts" USING btree ("status") WHERE status = 'running';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_org_config_drafts_created" ON "app"."org_config_drafts" USING btree ("created_at");