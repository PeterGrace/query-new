-- migrate:per-statement
-- claude_calls.surface: the surface of the call's run, written with the call
-- (DAT-1583). Usage leaves out eval spend by it: the retention purge deletes
-- eval runs (DAT-1525) and sets their calls' run_id to null, so the run can no
-- longer say the call was an eval's. Older builds never write the column; Usage
-- falls back to the run's surface for their rows.
--
-- Per-statement, so the ADD COLUMN's ACCESS EXCLUSIVE lock is released before
-- the backfill: held across it, every claude_calls read and write (the token
-- budgets that admit each run included) would wait for the whole update.
--
-- The backfill marks the calls of eval runs that still exist, the only ones
-- Usage needs it for: the others' runs give their surface until they are
-- deleted. Calls whose eval run is already gone keep null: nothing left says
-- which surface they had.
--
-- Safe to re-run: IF NOT EXISTS, and the backfill skips calls already set.
ALTER TABLE "app"."claude_calls" ADD COLUMN IF NOT EXISTS "surface" text;
--> statement-breakpoint
UPDATE "app"."claude_calls" AS c
SET "surface" = r."surface"
FROM "app"."runs" AS r
WHERE r."id" = c."run_id"
  AND r."surface" = 'eval'
  AND c."surface" IS NULL;
