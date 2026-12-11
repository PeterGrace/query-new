-- Comment threads can be resolved and reopened, recording who and when
-- (DAT-1346), and an @mention notification links to its comment and to the
-- page it opens. Idempotent, as the shared preview DB may have run it.
ALTER TABLE "app"."artifact_comments" ADD COLUMN IF NOT EXISTS "resolved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."artifact_comments" ADD COLUMN IF NOT EXISTS "resolved_by" uuid;--> statement-breakpoint
ALTER TABLE "app"."notifications" ADD COLUMN IF NOT EXISTS "comment_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."notifications" ADD COLUMN IF NOT EXISTS "link" text;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."artifact_comments" ADD CONSTRAINT "artifact_comments_resolved_by_profiles_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."notifications" ADD CONSTRAINT "notifications_comment_id_artifact_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "app"."artifact_comments"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notifications_comment_id" ON "app"."notifications" USING btree ("comment_id");
