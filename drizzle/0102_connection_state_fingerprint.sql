-- The settings each connection_state result was recorded for (DAT-1686): a
-- fingerprint of the connection's type, settings and secret references
-- (src/lib/warehouse/connection-state.ts, connectionFingerprint). The reader
-- shows a test, refresh or health only while its fingerprint matches the
-- current settings, so rows from before this migration read as never tested.
--
-- Expand only: nullable columns older builds never read; their writes leave
-- the fingerprint as it was. RLS unchanged (same table).
--
-- Safe to re-run: IF NOT EXISTS.
ALTER TABLE "app"."connection_state" ADD COLUMN IF NOT EXISTS "last_test_fingerprint" text;
--> statement-breakpoint
ALTER TABLE "app"."connection_state" ADD COLUMN IF NOT EXISTS "last_schema_refresh_fingerprint" text;
--> statement-breakpoint
ALTER TABLE "app"."connection_state" ADD COLUMN IF NOT EXISTS "health_fingerprint" text;
