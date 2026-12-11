-- migrate:per-statement
-- claude_calls outlive their run (DAT-1448): run_id is set to NULL when the
-- run goes, instead of the row cascading away with it. The org's token budgets
-- (dailyLlmTokens, monthlyLlmTokens) and the Usage page's spend sum these rows,
-- so deleting a conversation (sessions -> runs -> claude_calls) lowered them.
--
-- Per statement (scripts/migrate.mjs), so the VALIDATE commits apart from the
-- swap. The swap is one statement, so no run delete falls between the drop and
-- the add. The old FK is found by column, not by name: databases built from
-- 0020's inline REFERENCES call it "claude_calls_run_id_fkey", db:push ones
-- drizzle's name. The new one is added NOT VALID (a brief lock, no scan).
--
-- Safe to re-run: the swap is skipped once a SET NULL foreign key on run_id
-- exists, and validating a valid constraint is a no-op.
DO $$
DECLARE fk text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'app.claude_calls'::regclass AND contype = 'f'
      AND confrelid = 'app.runs'::regclass AND confdeltype = 'n'
  ) THEN
    FOR fk IN
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'app.claude_calls'::regclass AND contype = 'f' AND confrelid = 'app.runs'::regclass
    LOOP
      EXECUTE format('ALTER TABLE "app"."claude_calls" DROP CONSTRAINT %I', fk);
    END LOOP;
    ALTER TABLE "app"."claude_calls" ADD CONSTRAINT "claude_calls_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "app"."runs"("id") ON DELETE set null ON UPDATE no action NOT VALID;
  END IF;
END $$;--> statement-breakpoint
-- A scan, under SHARE UPDATE EXCLUSIVE: reads and writes go on.
ALTER TABLE "app"."claude_calls" VALIDATE CONSTRAINT "claude_calls_run_id_runs_id_fk";
