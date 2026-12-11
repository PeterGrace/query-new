-- App bookmarks (DAT-1669): a user keeps an app someone else made, from
-- Explore or a link, in their My Apps. The dashboard_bookmarks shape
-- (drizzle/0017): no org_id, scoped through the workflow's. A new table: older
-- builds never read or write it.
--
-- A personal row, so a deleted account's request may not write one, as
-- drizzle/0096 does for dashboard_bookmarks.
--
-- Safe to re-run: IF NOT EXISTS, the constraints are guarded and the trigger
-- is created or replaced.
CREATE TABLE IF NOT EXISTS "app"."workflow_bookmarks" (
	"user_id" uuid NOT NULL,
	"workflow_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_bookmarks_user_id_workflow_id_pk" PRIMARY KEY("user_id","workflow_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."workflow_bookmarks"
    ADD CONSTRAINT "workflow_bookmarks_user_id_profiles_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."workflow_bookmarks"
    ADD CONSTRAINT "workflow_bookmarks_workflow_id_workflows_id_fk"
    FOREIGN KEY ("workflow_id") REFERENCES "app"."workflows"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workflow_bookmarks_workflow_id" ON "app"."workflow_bookmarks" USING btree ("workflow_id");
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "workflow_bookmarks_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."workflow_bookmarks"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
