-- Chat artifacts keep the SQL behind their rows (DAT-980), so it can be shown,
-- edited and re-run without a new agent run. Null for artifacts with no single
-- backing query and for every artifact saved before this. Idempotent, as the
-- shared preview DB may have run it.
ALTER TABLE "app"."artifacts" ADD COLUMN IF NOT EXISTS "query" text;--> statement-breakpoint
ALTER TABLE "app"."artifacts" ADD COLUMN IF NOT EXISTS "query_params" jsonb;
