-- migrate:per-statement
-- view_access and edit_access replace the is_public and org_can_edit booleans
-- of sessions and dashboards (DAT-1264, Project 11.4), so a dashboard can be
-- viewable by its org without being public to anyone with the link
-- (src/lib/access/visibility.ts). Behaviour-neutral: every row maps to what its
-- booleans granted.
--   sessions.view_access   = is_public    ? 'org'    : 'private'
--   dashboards.view_access = is_public    ? 'public' : 'private'
--   edit_access            = org_can_edit ? 'org'    : 'private'
--
-- Builds from before this read and write only the booleans, on the same
-- database, so a trigger per table keeps the two in sync: a write that changes
-- the enums sets the booleans from them, one that changes only the booleans
-- sets the enums (an INSERT that leaves an enum at its default but sets its
-- boolean comes from an older build). Once no running build reads
-- the booleans, a follow-up drops:
--   - is_public and org_can_edit on both tables;
--   - both triggers and both functions;
--   - idx_dashboards_public_updated_at (on is_public; superseded by
--     idx_dashboards_view_public_updated_at below);
--   - idx_dashboards_public_certified_updated, left by 0018 and not in schema.ts.
--
-- Per statement (scripts/migrate.mjs), each idempotent:
--   - ADD COLUMN with a constant default does not rewrite the table.
--   - The triggers come before the backfill, so a write by an older build after
--     the columns exist is either synced by a trigger or caught by the backfill.
--   - The backfill only touches rows still at the default, and the trigger
--     sets their booleans from the new value, which they already have.
--   - The checks are NOT VALID, then validated (which blocks no writes).
--   - The gallery index is built concurrently; idx_dashboards_public_updated_at
--     goes with is_public.
ALTER TABLE "app"."sessions" ADD COLUMN IF NOT EXISTS "view_access" text DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."sessions" ADD COLUMN IF NOT EXISTS "edit_access" text DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."dashboards" ADD COLUMN IF NOT EXISTS "view_access" text DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."dashboards" ADD COLUMN IF NOT EXISTS "edit_access" text DEFAULT 'private' NOT NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "app"."sessions_sync_access"() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.view_access = 'private' AND NEW.is_public THEN
      NEW.view_access := 'org';
    ELSE
      NEW.is_public := NEW.view_access = 'org';
    END IF;
    IF NEW.edit_access = 'private' AND NEW.org_can_edit THEN
      NEW.edit_access := 'org';
    ELSE
      NEW.org_can_edit := NEW.edit_access = 'org';
    END IF;
  ELSE
    IF NEW.view_access IS DISTINCT FROM OLD.view_access THEN
      NEW.is_public := NEW.view_access = 'org';
    ELSIF NEW.is_public IS DISTINCT FROM OLD.is_public THEN
      NEW.view_access := CASE WHEN NEW.is_public THEN 'org' ELSE 'private' END;
    END IF;
    IF NEW.edit_access IS DISTINCT FROM OLD.edit_access THEN
      NEW.org_can_edit := NEW.edit_access = 'org';
    ELSIF NEW.org_can_edit IS DISTINCT FROM OLD.org_can_edit THEN
      NEW.edit_access := CASE WHEN NEW.org_can_edit THEN 'org' ELSE 'private' END;
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
-- Dashboard view 'org' has no boolean of its own: is_public stays false.
-- An older build can only set is_public false on a 'public' dashboard (it
-- already is false on an 'org' one), which makes it private.
CREATE OR REPLACE FUNCTION "app"."dashboards_sync_access"() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.view_access = 'private' AND NEW.is_public THEN
      NEW.view_access := 'public';
    ELSE
      NEW.is_public := NEW.view_access = 'public';
    END IF;
    IF NEW.edit_access = 'private' AND NEW.org_can_edit THEN
      NEW.edit_access := 'org';
    ELSE
      NEW.org_can_edit := NEW.edit_access = 'org';
    END IF;
  ELSE
    IF NEW.view_access IS DISTINCT FROM OLD.view_access THEN
      NEW.is_public := NEW.view_access = 'public';
    ELSIF NEW.is_public IS DISTINCT FROM OLD.is_public THEN
      NEW.view_access := CASE WHEN NEW.is_public THEN 'public' ELSE 'private' END;
    END IF;
    IF NEW.edit_access IS DISTINCT FROM OLD.edit_access THEN
      NEW.org_can_edit := NEW.edit_access = 'org';
    ELSIF NEW.org_can_edit IS DISTINCT FROM OLD.org_can_edit THEN
      NEW.edit_access := CASE WHEN NEW.org_can_edit THEN 'org' ELSE 'private' END;
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
-- UPDATE OF: the frequent writes that touch none of the four (titles,
-- updated_at, layouts) do not fire it. Dropped and created in one statement,
-- so no write slips between.
DO $$ BEGIN
  DROP TRIGGER IF EXISTS "sessions_sync_access" ON "app"."sessions";
  CREATE TRIGGER "sessions_sync_access" BEFORE INSERT OR UPDATE OF "is_public", "org_can_edit", "view_access", "edit_access"
    ON "app"."sessions" FOR EACH ROW EXECUTE FUNCTION "app"."sessions_sync_access"();
END $$;--> statement-breakpoint
DO $$ BEGIN
  DROP TRIGGER IF EXISTS "dashboards_sync_access" ON "app"."dashboards";
  CREATE TRIGGER "dashboards_sync_access" BEFORE INSERT OR UPDATE OF "is_public", "org_can_edit", "view_access", "edit_access"
    ON "app"."dashboards" FOR EACH ROW EXECUTE FUNCTION "app"."dashboards_sync_access"();
END $$;--> statement-breakpoint
UPDATE "app"."sessions" SET "view_access" = 'org' WHERE "is_public" AND "view_access" = 'private';--> statement-breakpoint
UPDATE "app"."sessions" SET "edit_access" = 'org' WHERE "org_can_edit" AND "edit_access" = 'private';--> statement-breakpoint
UPDATE "app"."dashboards" SET "view_access" = 'public' WHERE "is_public" AND "view_access" = 'private';--> statement-breakpoint
UPDATE "app"."dashboards" SET "edit_access" = 'org' WHERE "org_can_edit" AND "edit_access" = 'private';--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."sessions" ADD CONSTRAINT "sessions_view_access_check" CHECK ("app"."sessions"."view_access" IN ('private','org')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."sessions" ADD CONSTRAINT "sessions_edit_access_check" CHECK ("app"."sessions"."edit_access" IN ('private','org')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."dashboards" ADD CONSTRAINT "dashboards_view_access_check" CHECK ("app"."dashboards"."view_access" IN ('private','org','public')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."dashboards" ADD CONSTRAINT "dashboards_edit_access_check" CHECK ("app"."dashboards"."edit_access" IN ('private','org')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
ALTER TABLE "app"."sessions" VALIDATE CONSTRAINT "sessions_view_access_check";--> statement-breakpoint
ALTER TABLE "app"."sessions" VALIDATE CONSTRAINT "sessions_edit_access_check";--> statement-breakpoint
ALTER TABLE "app"."dashboards" VALIDATE CONSTRAINT "dashboards_view_access_check";--> statement-breakpoint
ALTER TABLE "app"."dashboards" VALIDATE CONSTRAINT "dashboards_edit_access_check";--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_dashboards_view_public_updated_at" ON "app"."dashboards" USING btree ("updated_at" DESC NULLS LAST) WHERE "view_access" = 'public';
