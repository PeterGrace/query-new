-- The notifications panel's archive and email setting:
-- notifications.archived_at is set when "Clear all" moves a notification out of
-- the inbox (null = in the inbox); profiles.email_notifications is the person's
-- choice to also get each new notification by email (off by default, so nobody
-- starts receiving mail from this migration).
--
-- Expand only: a nullable column and a defaulted one that older builds never
-- read. RLS unchanged (same tables).
--
-- Safe to re-run: IF NOT EXISTS.
ALTER TABLE "app"."notifications" ADD COLUMN IF NOT EXISTS "archived_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN IF NOT EXISTS "email_notifications" boolean DEFAULT false NOT NULL;
