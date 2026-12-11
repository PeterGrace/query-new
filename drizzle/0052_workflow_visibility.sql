-- Until now any signed-in user could open any app from its link, and is_public
-- only listed it in Explore. Existing apps keep exactly that: listed ones become
-- 'org', the rest 'link'. The backfill runs only when the column is added, so
-- re-running this leaves owners' later choices alone. The column default is
-- the closed 'private': the app sets visibility on every insert, so it only
-- applies to rows a build from before this migration inserts.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'app' AND table_name = 'workflows' AND column_name = 'visibility'
  ) THEN
    ALTER TABLE "app"."workflows" ADD COLUMN "visibility" text DEFAULT 'link' NOT NULL;
    UPDATE "app"."workflows" SET "visibility" = 'org' WHERE "is_public";
    ALTER TABLE "app"."workflows" ALTER COLUMN "visibility" SET DEFAULT 'private';
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workflows_visibility" ON "app"."workflows" USING btree ("visibility");--> statement-breakpoint
ALTER TABLE "app"."workflows" DROP CONSTRAINT IF EXISTS "workflows_visibility_check";--> statement-breakpoint
ALTER TABLE "app"."workflows" ADD CONSTRAINT "workflows_visibility_check" CHECK ("app"."workflows"."visibility" IN ('private','link','org'));
