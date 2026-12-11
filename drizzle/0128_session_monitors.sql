-- migrate:per-statement
-- Chat monitors (DAT-2077, src/lib/monitors): session_monitors holds a chat's
-- monitor and session_monitor_slots one row per decided slot. runs gains
-- monitor_id, and runs_surface_check admits 'monitor'.
--
-- Older builds never read the new tables or column. They would pick up a
-- queued 'monitor' run, though, and run its marker text as a chat question;
-- nothing creates one until the monitors switch is on, and the rollout turns
-- it on only once every build knows the surface.
--
-- The org_isolation policies are the same as drizzle/0075_rls_policies.sql's
-- and, like those, inert until RLS is enabled on the table. The owner gets
-- drizzle/0095's trigger refusing a deleted profile.
--
-- Per statement (scripts/migrate.mjs): runs is busy, so its constraint swap
-- holds only its own lock. The new constraint is added NOT VALID (no scan under
-- the ACCESS EXCLUSIVE lock) and validated in its own statement, which takes a
-- lock writes don't wait behind. Safe to re-run: IF NOT EXISTS, the
-- constraints and policies are guarded, the trigger is created or replaced,
-- and the swap runs only while the constraint lacks 'monitor'.
--
-- The swap composes: the new constraint admits this build's surfaces plus
-- every value the existing one admits, so a preview database shared with a
-- branch that added its own surface keeps it. A later migration that changes
-- runs_surface_check must compose (union) the same way, never hard-code the list.
CREATE TABLE IF NOT EXISTS "app"."session_monitor_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"monitor_id" uuid NOT NULL,
	"slot_number" integer NOT NULL,
	"slot_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"run_id" uuid,
	"report_message_id" uuid,
	"ended_at" timestamp with time zone,
	"notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_monitor_slots_monitor_slot_key" UNIQUE("monitor_id","slot_number")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app"."session_monitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"instructions" text NOT NULL,
	"baseline" text DEFAULT '' NOT NULL,
	"connection_ids" text[] NOT NULL,
	"model" text NOT NULL,
	"story_blocks" boolean NOT NULL,
	"cron_expression" text NOT NULL,
	"schedule_label" text NOT NULL,
	"timezone" text NOT NULL,
	"slot_times" timestamp with time zone[] NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"next_run_at" timestamp with time zone,
	"status" text DEFAULT 'active' NOT NULL,
	"status_reason" text,
	"unread_since" timestamp with time zone DEFAULT now() NOT NULL,
	"skip_notified_at" timestamp with time zone,
	"transition_notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "monitor_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_monitor_slots" ADD CONSTRAINT "session_monitor_slots_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_monitor_slots" ADD CONSTRAINT "session_monitor_slots_monitor_id_session_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "app"."session_monitors"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_monitor_slots" ADD CONSTRAINT "session_monitor_slots_report_message_id_messages_id_fk" FOREIGN KEY ("report_message_id") REFERENCES "app"."messages"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_monitors" ADD CONSTRAINT "session_monitors_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_monitors" ADD CONSTRAINT "session_monitors_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_monitors" ADD CONSTRAINT "session_monitors_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_monitor_slots_run_id" ON "app"."session_monitor_slots" USING btree ("run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_monitor_slots_report_message_id" ON "app"."session_monitor_slots" USING btree ("report_message_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_monitor_slots_unnotified" ON "app"."session_monitor_slots" USING btree ("org_id") WHERE notified_at IS NULL AND ended_at IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "session_monitors_live_session_key" ON "app"."session_monitors" USING btree ("session_id") WHERE status IN ('active','paused');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_monitors_session_id" ON "app"."session_monitors" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_monitors_status_next_run" ON "app"."session_monitors" USING btree ("status","next_run_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_monitors_org_id" ON "app"."session_monitors" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_monitors_user_id" ON "app"."session_monitors" USING btree ("user_id");
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'session_monitors' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."session_monitors" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'session_monitor_slots' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."session_monitor_slots" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "session_monitors_refuse_deleted_profile" BEFORE INSERT OR UPDATE OF "user_id" ON "app"."session_monitors"
  FOR EACH ROW EXECUTE FUNCTION "app"."refuse_deleted_profile_grant"('user_id');
--> statement-breakpoint
DO $$
DECLARE
  def text;
  surfaces text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
   WHERE conrelid = '"app"."runs"'::regclass AND conname = 'runs_surface_check';
  IF def IS NULL OR def NOT LIKE '%''monitor''%' THEN
    -- This build's surfaces, then any other value the constraint already admits.
    SELECT string_agg(quote_literal(v), ',' ORDER BY ord, v) INTO surfaces FROM (
      SELECT v, min(ord) AS ord FROM (
        SELECT b.v, b.ord FROM unnest(ARRAY['chat','dashboard','drilldown','workflow','builder','certification','mcp','slack','eval','paper','monitor']) WITH ORDINALITY AS b(v, ord)
        UNION ALL
        SELECT r.m[1], 1000 FROM regexp_matches(coalesce(def, ''), '''([^'']*)''', 'g') AS r(m)
      ) u GROUP BY v
    ) s;
    EXECUTE format('ALTER TABLE "app"."runs" DROP CONSTRAINT IF EXISTS "runs_surface_check", ADD CONSTRAINT "runs_surface_check" CHECK (surface IN (%s)) NOT VALID', surfaces);
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "app"."runs" VALIDATE CONSTRAINT "runs_surface_check";
