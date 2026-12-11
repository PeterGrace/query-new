-- Per-org data keys for the org secrets store (DAT-1290): envelope encryption,
-- each org's secrets under a key of its own, stored wrapped by the master key
-- (src/lib/org-config/org-data-keys.ts). A new table: older builds never read
-- it, and nothing here changes org_secrets.
--
-- The org_isolation policy is the same as drizzle/0075_rls_policies.sql's and,
-- like those, inert until RLS is enabled on the table. The app reads and writes
-- this table only inside runWithOrg(orgId).
--
-- Safe to re-run: IF NOT EXISTS, and the constraint and policy are guarded.
CREATE TABLE IF NOT EXISTS "app"."org_data_keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"wrapped_key" "bytea" NOT NULL,
	"master_key_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_data_keys_org_id_key" UNIQUE("org_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."org_data_keys" ADD CONSTRAINT "org_data_keys_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'org_data_keys' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."org_data_keys" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
