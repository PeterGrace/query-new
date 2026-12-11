-- Analyst-hours-saved estimates: one row per evaluated conversation (session).
-- Populated by the nightly judge (src/lib/scheduler/time-saved-job.ts) and the
-- backfill script. Powers the "Hours Saved" chart on /usage.
CREATE TABLE IF NOT EXISTS "app"."time_saved_estimates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL,
  "user_id" uuid,
  "activity_date" timestamp with time zone NOT NULL,
  "is_analytical" boolean NOT NULL,
  "answer_quality" text NOT NULL,
  "complexity_tier" text NOT NULL,
  "hours_saved" numeric(6, 2) DEFAULT '0' NOT NULL,
  "signals" jsonb,
  "rationale" text,
  "judge_model" text NOT NULL,
  "rubric_version" text NOT NULL,
  "evaluated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "time_saved_estimates_session_key" UNIQUE("session_id")
);

DO $$ BEGIN
  ALTER TABLE "app"."time_saved_estimates"
    ADD CONSTRAINT "time_saved_estimates_session_id_sessions_id_fk"
    FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  ALTER TABLE "app"."time_saved_estimates"
    ADD CONSTRAINT "time_saved_estimates_user_id_profiles_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;

CREATE INDEX IF NOT EXISTS "idx_time_saved_estimates_activity_date"
  ON "app"."time_saved_estimates" USING btree ("activity_date");
