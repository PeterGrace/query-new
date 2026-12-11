CREATE TABLE "app"."audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_email" text NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"metadata" jsonb
);
--> statement-breakpoint
CREATE INDEX "idx_audit_events_action_created" ON "app"."audit_events" USING btree ("action","created_at");