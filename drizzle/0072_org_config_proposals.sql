-- Safe to re-run (DAT-1419): the shared preview database applied this under
-- its pre-renumbering journal timestamp, so it sees it as pending again.
CREATE TABLE IF NOT EXISTS "app"."org_config_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"file" text NOT NULL,
	"base_version" integer NOT NULL,
	"proposed_content" text NOT NULL,
	"summary" text NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"session_id" uuid,
	"message_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_config_proposals_file_check" CHECK (file IN ('knowledge.md','semantic.yaml')),
	CONSTRAINT "org_config_proposals_status_check" CHECK (status IN ('pending','accepted','rejected','superseded'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."org_config_proposals" ADD CONSTRAINT "org_config_proposals_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."org_config_proposals" ADD CONSTRAINT "org_config_proposals_created_by_user_id_profiles_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."org_config_proposals" ADD CONSTRAINT "org_config_proposals_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."org_config_proposals" ADD CONSTRAINT "org_config_proposals_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "app"."messages"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_org_config_proposals_org_status_created" ON "app"."org_config_proposals" USING btree ("org_id","status","created_at");