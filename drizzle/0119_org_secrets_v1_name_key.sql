-- v1 org secret names stay unique across orgs (DAT-1542). A v1 secret is
-- encrypted under the one deployment-wide key with only its name as associated
-- data, so once step 2 of DAT-1541 (DAT-1543) drops the name-only primary key,
-- org A v1 ciphertext copied into org B row of the same name would decrypt in
-- org B. This partial unique index refuses that row, as the name-only key does
-- today. v2 rows bind their org themselves and are left out: after step 2 two
-- orgs can share a name, as long as at most one of them still holds it as v1.
--
-- While the name-only primary key exists, every name is unique anyway, so no
-- existing row can violate this index and older builds on the shared preview
-- database behave as before. Their ON CONFLICT ("name") keeps its arbiter, and
-- a name another org holds still fails on org_secrets_pkey, which is checked
-- first (the older index).
--
-- The shared preview database may already hold a name in two orgs (see 0090).
-- If two of those rows are v1, the index is not built and a warning names the
-- fix: move them to v2 with the ORG_DATA_KEYS backfill (DAT-1430). The share
-- lock is taken before the check, so no v1 row can land between the check and
-- the build. org_secrets is small, so a plain CREATE INDEX is fine. Safe to re-run.
DO $$ BEGIN
  LOCK TABLE "app"."org_secrets" IN SHARE MODE;
  IF EXISTS (SELECT name FROM "app"."org_secrets" WHERE key_version = 1 GROUP BY name HAVING count(*) > 1) THEN
    RAISE WARNING 'org_secrets: a v1 secret name is held by more than one org, so org_secrets_v1_name_key was not created (DAT-1542); run the ORG_DATA_KEYS backfill (scripts/backfill-org-data-keys.ts) to move them to v2.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "org_secrets_v1_name_key" ON "app"."org_secrets" USING btree ("name") WHERE "app"."org_secrets"."key_version" = 1;
  END IF;
END $$;
