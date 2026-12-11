-- Org and account deletion (DAT-1303). organizations gets a 'deleted' status
-- and deleted_at, the start of the 30-day window before the purge
-- (src/lib/orgs/deletion.ts); a check keeps the two in step. profiles gets
-- deleted_at for an account its owner deleted (src/lib/roles/account-deletion.ts).
-- Older builds never write 'deleted' and admit only 'active' orgs, so a deleted
-- org is refused by them too; the status check is replaced, not narrowed.
--
-- No new org_id table, so no RLS policy. Safe to re-run: the old status check
-- is dropped if present, columns are IF NOT EXISTS, constraints are guarded.
ALTER TABLE "app"."organizations" DROP CONSTRAINT IF EXISTS "organizations_status_check";--> statement-breakpoint
ALTER TABLE "app"."organizations" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."organizations" ADD CONSTRAINT "organizations_deleted_at_check" CHECK ((status = 'deleted') = (deleted_at IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."organizations" ADD CONSTRAINT "organizations_status_check" CHECK (status IN ('active','suspended','deleted'));
EXCEPTION WHEN duplicate_object THEN null;
END $$;
