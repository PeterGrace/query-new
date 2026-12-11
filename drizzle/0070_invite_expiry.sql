-- Pending adds expire, and can be declined (DAT-1300).
--   - expires_at defaults to 14 days out (INVITE_EXPIRY_DAYS in schema.ts), so
--     a build from before this, which inserts without it, still writes
--     expiring adds; such builds already honour expires_at when reading.
--   - No backfill: an add from before this keeps a null expires_at, read as
--     never expiring, so nobody already waiting is turned away at deploy.
--     Resending one gives it an expiry.
--   - 'declined' joins the status check. Older builds never write it and only
--     read 'pending' rows.
-- One transaction, so the check is never missing. org_invites is small, so
-- validating it inline is brief.
ALTER TABLE "app"."org_invites" DROP CONSTRAINT IF EXISTS "org_invites_status_check";--> statement-breakpoint
ALTER TABLE "app"."org_invites" ALTER COLUMN "expires_at" SET DEFAULT now() + interval '14 days';--> statement-breakpoint
ALTER TABLE "app"."org_invites" ADD CONSTRAINT "org_invites_status_check" CHECK (status IN ('pending','accepted','revoked','expired','declined'));
