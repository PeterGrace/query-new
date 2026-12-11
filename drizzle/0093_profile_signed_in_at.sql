-- profiles.signed_in_at: the last sign-in (DAT-1477). Open sign-up exempts only
-- a profile that has signed in from the disposable-domain refusal and the
-- sign-up rate limit; chat invites created profiles for any typed address
-- before DAT-1459, and those must not count as accounts. Older builds never
-- read or write the column.
--
-- The backfill counts as signed in every existing profile with evidence it did:
-- a role above member, an org membership (joined at sign-in or in the app), or
-- a conversation of its own. One with none of these signs up again on its next
-- sign-in (rate-limited once, refused on a disposable domain). The time it
-- signed in isn't known, so it takes the profile's creation time.
--
-- Safe to re-run: IF NOT EXISTS, and the backfill skips profiles already set.
ALTER TABLE "app"."profiles" ADD COLUMN IF NOT EXISTS "signed_in_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "app"."profiles" AS p
SET "signed_in_at" = COALESCE(p."created_at", now())
WHERE p."signed_in_at" IS NULL
  AND (
    p."role" <> 'member'
    OR EXISTS (SELECT 1 FROM "app"."org_memberships" m WHERE m."profile_id" = p."id")
    OR EXISTS (SELECT 1 FROM "app"."sessions" s WHERE s."user_id" = p."id")
  );
