-- Mode context for queued runs (DAT-806): startNextQueuedRun restores these so
-- dequeued runs execute in the same mode as immediate ones. See the runs table
-- comment in src/lib/db/schema.ts for the no-FK rationale.
ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "dashboard_id" uuid;
ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "workflow_id" uuid;
