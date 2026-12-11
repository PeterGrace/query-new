ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "input_tokens" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "output_tokens" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "cache_creation_tokens" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "cache_read_tokens" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_runs_user_created" ON "app"."runs" USING btree ("user_id", "created_at");
