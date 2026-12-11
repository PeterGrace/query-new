ALTER TABLE "app"."dashboard_certification_reviews" ADD COLUMN "dashboard_title" text;--> statement-breakpoint
ALTER TABLE "app"."dashboard_certification_reviews" ADD COLUMN "loop_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."dashboard_certification_reviews" ADD COLUMN "round" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."dashboard_certification_reviews" ADD COLUMN "fix_run_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."dashboard_certification_reviews" ADD COLUMN "loop_stop_reason" text;--> statement-breakpoint
ALTER TABLE "app"."dashboard_versions" ADD COLUMN "certified_review_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."dashboards" ADD COLUMN "certified_version_id" uuid;