-- migrate:per-statement
-- Who really sent a steer (DAT-1975): the admin who sent it while
-- impersonating messages.created_by_user_id, else null. Set by the steer
-- route and a plan edit's steer (src/lib/plans/steer.ts). A running run takes
-- a steer only when it matches the run's runs.acting_user_id (drizzle/0122,
-- DAT-1971), and a steer requeued at the end of a run gives it to the new
-- run's acting_user_id (src/lib/agent/run-steering.ts), so the audit events of
-- what the steer asked for name the admin. Attribution only. A column rather
-- than a metadata key: the messages API sends metadata to every viewer of the
-- session, and the admin is for the audit log only.
--
-- Expand only. messages is written on every turn, so each step is its own
-- statement with the least lock it can take:
--   - ADD COLUMN of a nullable column without a default: a catalog change,
--     no rewrite; its brief ACCESS EXCLUSIVE lock is waited for under the
--     per-statement lock_timeout and retried.
--   - The foreign key is added NOT VALID (no scan under the lock that blocks
--     writes), then validated on its own: VALIDATE CONSTRAINT takes SHARE
--     UPDATE EXCLUSIVE, which app reads and writes don't wait behind. Every
--     existing row is null, so it passes.
--   - ON DELETE SET NULL looks rows up by acting_user_id when a profile is
--     deleted: a partial index (it is rarely set), built CONCURRENTLY.
--
-- No backfill: nothing recorded who sent past steers. Older builds sharing
-- the database neither read nor write it; the steers they save leave it null,
-- as an unimpersonated steer's.
--
-- Safe to re-run: IF NOT EXISTS, a duplicate_object guard, and VALIDATE of a
-- valid constraint does nothing.
ALTER TABLE "app"."messages" ADD COLUMN IF NOT EXISTS "acting_user_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."messages" ADD CONSTRAINT "messages_acting_user_id_profiles_id_fk" FOREIGN KEY ("acting_user_id") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action NOT VALID;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
ALTER TABLE "app"."messages" VALIDATE CONSTRAINT "messages_acting_user_id_profiles_id_fk";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_messages_acting_user" ON "app"."messages" USING btree ("acting_user_id") WHERE acting_user_id IS NOT NULL;
