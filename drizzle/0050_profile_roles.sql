-- First shipped as 0049_profile_roles. Renumbered after main took 0049, so a
-- database that already ran the old entry (the shared preview DB) sees this as
-- new: every statement must be a no-op there.
ALTER TABLE "app"."profiles" ADD COLUMN IF NOT EXISTS "role" text DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN IF NOT EXISTS "disabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."profiles" DROP CONSTRAINT IF EXISTS "profiles_role_check";--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD CONSTRAINT "profiles_role_check" CHECK (role IN ('owner','admin','member'));