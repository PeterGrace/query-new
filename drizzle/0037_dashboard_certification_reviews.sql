CREATE TABLE "app"."dashboard_certification_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dashboard_id" uuid NOT NULL,
	"run_id" uuid,
	"requested_by" uuid NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"content_hash" text NOT NULL,
	"pre_audit" jsonb,
	"widgets" jsonb,
	"fix_plan" jsonb,
	"summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "app"."dashboards" ADD COLUMN "certified_review_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."dashboards" ADD COLUMN "certified_content_hash" text;--> statement-breakpoint
ALTER TABLE "app"."dashboard_certification_reviews" ADD CONSTRAINT "dashboard_certification_reviews_dashboard_id_dashboards_id_fk" FOREIGN KEY ("dashboard_id") REFERENCES "app"."dashboards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."dashboard_certification_reviews" ADD CONSTRAINT "dashboard_certification_reviews_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "app"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."dashboard_certification_reviews" ADD CONSTRAINT "dashboard_certification_reviews_requested_by_profiles_id_fk" FOREIGN KEY ("requested_by") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_dashboard_cert_reviews_dashboard_created" ON "app"."dashboard_certification_reviews" USING btree ("dashboard_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "idx_dashboard_cert_reviews_run_id" ON "app"."dashboard_certification_reviews" USING btree ("run_id");