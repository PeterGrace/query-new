-- migrate:per-statement
-- History status bars (DAT-1417): when each user last viewed each session, so
-- a run that finished after it shows as a new result; and the indexes the
-- history list reads each session's latest run and latest message by.
-- Per statement and idempotent (scripts/migrate.mjs): the indexes are built
-- CONCURRENTLY on messages and runs, which every run writes.
CREATE TABLE IF NOT EXISTS "app"."session_reads" (
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"last_viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_reads_user_id_session_id_pk" PRIMARY KEY("user_id","session_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_reads"
    ADD CONSTRAINT "session_reads_user_id_profiles_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_reads"
    ADD CONSTRAINT "session_reads_session_id_sessions_id_fk"
    FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."session_reads"
    ADD CONSTRAINT "session_reads_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_reads_session_id" ON "app"."session_reads" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_session_reads_org_id" ON "app"."session_reads" USING btree ("org_id");
--> statement-breakpoint
-- Everything that finished before this feature counts as seen: without it,
-- every listed session with a completed run would show as a new result on
-- the first load after deploy. Owners and members, as the list shows both.
INSERT INTO "app"."session_reads" ("user_id", "session_id", "org_id", "last_viewed_at")
SELECT s."user_id", s."id", s."org_id", now()
FROM "app"."sessions" s
WHERE s."is_builder" = false AND s."workflow_id" IS NULL
UNION
SELECT m."user_id", s."id", s."org_id", now()
FROM "app"."session_members" m
JOIN "app"."sessions" s ON s."id" = m."session_id"
WHERE s."is_builder" = false AND s."workflow_id" IS NULL
ON CONFLICT ("user_id", "session_id") DO NOTHING;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_messages_session_created" ON "app"."messages" USING btree ("session_id","created_at");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_runs_session_created" ON "app"."runs" USING btree ("session_id","created_at");
