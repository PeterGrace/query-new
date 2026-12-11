-- migrate:per-statement
-- profiles.active_org_id (DAT-1368, Project 11.5a): the org a user last switched
-- to; null = the deployment's own org. Additive and idempotent, like 0059:
-- builds that don't know about it never read or write it, and every existing
-- row reads as null. Per statement (scripts/migrate.mjs), each one quick:
--   - ADD COLUMN with no default doesn't rewrite the table.
--   - The foreign key is added NOT VALID, so adding it scans nothing, then
--     validated: the column is all null, and VALIDATE CONSTRAINT doesn't block
--     writes. ON DELETE SET NULL: deleting an org moves its users back to the
--     deployment's org.
ALTER TABLE "app"."profiles" ADD COLUMN IF NOT EXISTS "active_org_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."profiles"
    ADD CONSTRAINT "profiles_active_org_id_organizations_id_fk"
    FOREIGN KEY ("active_org_id") REFERENCES "app"."organizations"("id") ON DELETE set null ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
ALTER TABLE "app"."profiles" VALIDATE CONSTRAINT "profiles_active_org_id_organizations_id_fk";
