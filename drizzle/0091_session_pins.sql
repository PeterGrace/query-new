-- Pinned conversations in the history panel: per user, so pinning a shared
-- session doesn't pin it for its other members. A new table: older builds never
-- read or write it.
--
-- The org_isolation policy is the same as drizzle/0075_rls_policies.sql's and,
-- like those, inert until RLS is enabled on the table.
--
-- Safe to re-run: IF NOT EXISTS, and the constraints and policy are guarded.
CREATE TABLE IF NOT EXISTS "app"."session_pins" (
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_pins_user_id_session_id_pk" PRIMARY KEY("user_id","session_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_pins"
    ADD CONSTRAINT "session_pins_user_id_profiles_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_pins"
    ADD CONSTRAINT "session_pins_session_id_sessions_id_fk"
    FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_pins"
    ADD CONSTRAINT "session_pins_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_pins_session_id" ON "app"."session_pins" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_pins_org_id" ON "app"."session_pins" USING btree ("org_id");
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'session_pins' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."session_pins" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
