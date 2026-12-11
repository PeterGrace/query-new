-- "Notify me when done": per-run opt-in for a Slack DM at terminal state.
-- Lives on `runs` (not client state) because agent execution is fire-and-forget —
-- the HTTP request is long gone when the run finishes, and queued runs must carry
-- the intent until they execute. Same rationale as 0023's mode-context columns.
-- IF NOT EXISTS because this column may already have been applied by hand via
-- `db:push` before migrations became a deployment step.
ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "notify_on_complete" boolean DEFAULT false NOT NULL;
