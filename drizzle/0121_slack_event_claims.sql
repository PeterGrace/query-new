-- Slack event claims (DAT-1941, src/lib/slack/webhook.ts): one row per Slack
-- Events API event an org's app handed to a reply. The webhook's insert is the
-- claim, so a retried or replayed delivery of the same event_id, on any replica,
-- finds the row and starts no second run. Per org, since a Slack Connect
-- channel's event reaches every org's app in it. The retention pass deletes
-- rows older than a day (src/lib/scheduler/retention-purge.ts). The
-- org_isolation policy is the same as drizzle/0075_rls_policies.sql's and, like
-- those, inert until RLS is enabled on the table. A new table older builds
-- never read or write: their webhook keeps handling every delivery.
--
-- Safe to re-run: IF NOT EXISTS, and the constraint and policy are guarded.
CREATE TABLE IF NOT EXISTS "app"."slack_event_claims" (
	"org_id" uuid NOT NULL,
	"event_id" text NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slack_event_claims_org_id_event_id_pk" PRIMARY KEY("org_id","event_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."slack_event_claims" ADD CONSTRAINT "slack_event_claims_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_slack_event_claims_org_claimed" ON "app"."slack_event_claims" USING btree ("org_id","claimed_at");
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'slack_event_claims' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."slack_event_claims" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
