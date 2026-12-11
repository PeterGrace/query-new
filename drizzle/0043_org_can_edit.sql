ALTER TABLE "app"."dashboards" ADD COLUMN "org_can_edit" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."sessions" ADD COLUMN "org_can_edit" boolean DEFAULT false NOT NULL;