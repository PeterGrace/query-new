-- Thread notifications (DAT-1980, src/lib/comments/notify-thread.ts): a new
-- comment notifies the thread's other participants (and a new thread, the
-- owner) in the app as a comment_reply notification, and queues a Slack DM in
-- comment_reply_slack_queue that the scheduler sends per person and thread
-- once the thread is quiet. profiles.slack_thread_notifications is the
-- person's opt-out of those DMs. The org_isolation policy is the same as
-- drizzle/0075_rls_policies.sql's and, like those, inert until RLS is enabled
-- on the table. Older builds never read the new table or column and never
-- write a comment_reply row.
--
-- Safe to re-run: IF NOT EXISTS, and the constraints and policy are guarded.
CREATE TABLE IF NOT EXISTS "app"."comment_reply_slack_queue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"user_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"comment_id" uuid NOT NULL,
	"app_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN IF NOT EXISTS "slack_thread_notifications" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."comment_reply_slack_queue" ADD CONSTRAINT "comment_reply_slack_queue_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."comment_reply_slack_queue" ADD CONSTRAINT "comment_reply_slack_queue_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."comment_reply_slack_queue" ADD CONSTRAINT "comment_reply_slack_queue_thread_id_artifact_comments_id_fk" FOREIGN KEY ("thread_id") REFERENCES "app"."artifact_comments"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."comment_reply_slack_queue" ADD CONSTRAINT "comment_reply_slack_queue_comment_id_artifact_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "app"."artifact_comments"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_comment_reply_slack_queue_recipient" ON "app"."comment_reply_slack_queue" USING btree ("org_id","user_id","thread_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_comment_reply_slack_queue_created_at" ON "app"."comment_reply_slack_queue" USING btree ("created_at");
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'comment_reply_slack_queue' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."comment_reply_slack_queue" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
