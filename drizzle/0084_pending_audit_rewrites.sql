-- Account deletions' audit log rewrites still to finish (DAT-1453,
-- src/lib/roles/account-deletion.ts): a row is written in the deletion's
-- transaction and deleted when the rewrite completes; the hourly sweep retries
-- the rest. A new table: older builds never read it.
--
-- Deployment-level, no org_id, and it holds the erased email, so its policy
-- admits only cross-org work (app.org_bypass, runCrossOrg in
-- src/lib/db/org-context.ts): no org's scope reads it. Like drizzle/0075's
-- policies, inert until RLS is enabled on the table.
--
-- superseded_at: when a new profile first took the record's email. A trigger
-- on profiles sets it, in the inserting statement, so every place that creates
-- a profile is covered, and it is when the profile was written
-- (clock_timestamp()), not when its transaction began: an invite join that
-- waited on the deletion's lock is still after it. The rewrite's grace (the
-- deleted account's own requests in flight) stops there, so a new account's
-- rows never take the old pseudonym, even once that account is deleted in turn
-- and its email gone. The function turns app.org_bypass on for its own UPDATE
-- and puts the caller's value back: the profile's writer has no cross-org
-- scope. With set_config, not a SET clause on the function: since Postgres 15
-- a SET clause naming a custom parameter needs superuser or GRANT SET ON
-- PARAMETER, and the prod migrator has neither (42501, DAT-1453).
--
-- Safe to re-run: IF NOT EXISTS, the policy is guarded, the function is
-- replaced, the trigger dropped and created again.
CREATE TABLE IF NOT EXISTS "app"."pending_audit_rewrites" (
	"profile_id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"cutoff" timestamp with time zone NOT NULL,
	"superseded_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'pending_audit_rewrites' AND policyname = 'cross_org_only') THEN
    CREATE POLICY "cross_org_only" ON "app"."pending_audit_rewrites" AS PERMISSIVE FOR ALL
      USING (current_setting('app.org_bypass', true) = 'on')
      WITH CHECK (current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "app"."profiles_supersede_audit_rewrites"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  prior text := current_setting('app.org_bypass', true);
BEGIN
  -- Transaction-local, so restored by hand; an error aborts the transaction
  -- (or its savepoint), which undoes it anyway.
  PERFORM set_config('app.org_bypass', 'on', true);
  UPDATE "app"."pending_audit_rewrites" SET "superseded_at" = clock_timestamp()
  WHERE "email" = NEW."email" AND "superseded_at" IS NULL;
  PERFORM set_config('app.org_bypass', coalesce(prior, ''), true);
  RETURN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  DROP TRIGGER IF EXISTS "profiles_supersede_audit_rewrites" ON "app"."profiles";
  CREATE TRIGGER "profiles_supersede_audit_rewrites" AFTER INSERT OR UPDATE OF "email" ON "app"."profiles"
    FOR EACH ROW WHEN (NEW."email" IS NOT NULL) EXECUTE FUNCTION "app"."profiles_supersede_audit_rewrites"();
END $$;
