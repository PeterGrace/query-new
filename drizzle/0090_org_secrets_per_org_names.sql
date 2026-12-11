-- Org secret names per org, step 1 of 2 (expand, DAT-1541): a unique key on
-- (org_id, name), which this build's saves upsert on.
--
-- The name-only primary key stays, like the global keys in 0060: every preview
-- applies its migrations to the one shared preview database (docs/DEBUGGING.md),
-- and older builds' rotate is INSERT ... ON CONFLICT ("name") DO UPDATE, which
-- errors once no unique key on name alone is left. So a name held by one org
-- still can't be used by another until step 2 drops it, once no build on the
-- shared preview database or prod predates this one.
--
-- org_secrets is small, so a plain CREATE INDEX is fine. Safe to re-run.
CREATE UNIQUE INDEX IF NOT EXISTS "org_secrets_org_id_name_key" ON "app"."org_secrets" USING btree ("org_id","name");--> statement-breakpoint
-- An earlier version of this migration (deployed from this branch to the
-- shared preview database) swapped the primary key to (org_id, name). Put the
-- name-only key back when the data allows it; the index above still enforces
-- (org_id, name). If a name is already held by two orgs, leave it: that
-- database then behaves like step 2, which current builds handle. A no-op on
-- prod and fresh databases, which never had org_secrets_org_id_name_pk.
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'app.org_secrets'::regclass AND conname = 'org_secrets_org_id_name_pk'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'app.org_secrets'::regclass AND conname = 'org_secrets_pkey'
  ) THEN
    IF EXISTS (SELECT name FROM "app"."org_secrets" GROUP BY name HAVING count(*) > 1) THEN
      RAISE WARNING 'org_secrets: a secret name is held by more than one org, so the name-only primary key org_secrets_pkey was not restored (DAT-1541); the table keeps org_secrets_org_id_name_pk and behaves like step 2.';
    ELSE
      BEGIN
        ALTER TABLE "app"."org_secrets" DROP CONSTRAINT "org_secrets_org_id_name_pk";
        ALTER TABLE "app"."org_secrets" ADD CONSTRAINT "org_secrets_pkey" PRIMARY KEY ("name");
      EXCEPTION
        -- A lock timeout must fail the deploy, so the next one retries.
        WHEN lock_not_available OR deadlock_detected THEN RAISE;
        WHEN OTHERS THEN
          RAISE WARNING 'org_secrets: could not restore the name-only primary key org_secrets_pkey (DAT-1541): % %', SQLSTATE, SQLERRM;
      END;
    END IF;
  END IF;
END $$;
