-- Re-runnable: the runner's liveness for a cancel (DAT-1475).
ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "heartbeat_at" timestamp with time zone;
