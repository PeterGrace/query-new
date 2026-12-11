-- Papers: collaborative documents backed by an agent session, like dashboards
-- (src/lib/paper). New tables older builds never read or write, plus:
--   * artifact_comments gains paper_id / quoted_text / author_kind / run_id,
--     and its target check becomes "exactly one of artifact, message, paper".
--     Older builds only write artifact or message comments, which still pass.
--   * runs gains paper_id, and runs_surface_check admits 'paper'. Older builds
--     never insert that surface.
--
-- The org_isolation policies are the same as drizzle/0075_rls_policies.sql's
-- and, like those, inert until RLS is enabled on the table.
--
-- Safe to re-run: IF NOT EXISTS, and the constraints and policies are guarded.
CREATE TABLE IF NOT EXISTS "app"."papers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"title" text DEFAULT 'Untitled' NOT NULL,
	"icon" text,
	"view_access" text DEFAULT 'private' NOT NULL,
	"edit_access" text DEFAULT 'private' NOT NULL,
	"ydoc_state" "bytea",
	"state_seq" bigint DEFAULT 0 NOT NULL,
	"content_text" text DEFAULT '' NOT NULL,
	"last_edited_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "papers_view_access_check" CHECK ("app"."papers"."view_access" IN ('private','org','public')),
	CONSTRAINT "papers_edit_access_check" CHECK ("app"."papers"."edit_access" IN ('private','org'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app"."paper_updates" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"paper_id" uuid NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"update" "bytea" NOT NULL,
	"client_id" text NOT NULL,
	"user_id" uuid,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app"."paper_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"paper_id" uuid NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"version_number" integer NOT NULL,
	"content" jsonb NOT NULL,
	"content_text" text DEFAULT '' NOT NULL,
	"author_kind" text NOT NULL,
	"author_user_id" uuid,
	"run_id" uuid,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paper_versions_paper_version_key" UNIQUE("paper_id","version_number"),
	CONSTRAINT "paper_versions_author_kind_check" CHECK (author_kind IN ('baseline','user','agent','auto','restore'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app"."paper_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"paper_id" uuid NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"content" "bytea" NOT NULL,
	"content_type" text NOT NULL,
	"sha256" text NOT NULL,
	"bytes" integer NOT NULL,
	"source" text DEFAULT 'upload' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paper_assets_content_type_check" CHECK (content_type IN ('image/png','image/jpeg','image/gif','image/webp')),
	CONSTRAINT "paper_assets_source_check" CHECK ("app"."paper_assets"."source" IN ('upload','agent'))
);
--> statement-breakpoint
ALTER TABLE "app"."artifact_comments" ADD COLUMN IF NOT EXISTS "paper_id" uuid;
--> statement-breakpoint
ALTER TABLE "app"."artifact_comments" ADD COLUMN IF NOT EXISTS "quoted_text" text;
--> statement-breakpoint
ALTER TABLE "app"."artifact_comments" ADD COLUMN IF NOT EXISTS "author_kind" text DEFAULT 'user' NOT NULL;
--> statement-breakpoint
ALTER TABLE "app"."artifact_comments" ADD COLUMN IF NOT EXISTS "run_id" uuid;
--> statement-breakpoint
ALTER TABLE "app"."runs" ADD COLUMN IF NOT EXISTS "paper_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."papers" ADD CONSTRAINT "papers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."papers" ADD CONSTRAINT "papers_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."papers" ADD CONSTRAINT "papers_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."papers" ADD CONSTRAINT "papers_last_edited_by_profiles_id_fk" FOREIGN KEY ("last_edited_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_updates" ADD CONSTRAINT "paper_updates_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "app"."papers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_updates" ADD CONSTRAINT "paper_updates_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_updates" ADD CONSTRAINT "paper_updates_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_versions" ADD CONSTRAINT "paper_versions_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "app"."papers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_versions" ADD CONSTRAINT "paper_versions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_versions" ADD CONSTRAINT "paper_versions_author_user_id_profiles_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_versions" ADD CONSTRAINT "paper_versions_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "app"."runs"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_assets" ADD CONSTRAINT "paper_assets_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "app"."papers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_assets" ADD CONSTRAINT "paper_assets_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_assets" ADD CONSTRAINT "paper_assets_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."artifact_comments" ADD CONSTRAINT "artifact_comments_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "app"."papers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."artifact_comments" ADD CONSTRAINT "artifact_comments_author_kind_check" CHECK ("app"."artifact_comments"."author_kind" IN ('user','agent'));
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
ALTER TABLE "app"."artifact_comments" DROP CONSTRAINT IF EXISTS "chk_comment_target";
--> statement-breakpoint
ALTER TABLE "app"."artifact_comments" ADD CONSTRAINT "chk_comment_target" CHECK (num_nonnulls(artifact_id, message_id, paper_id) = 1);
--> statement-breakpoint
ALTER TABLE "app"."runs" DROP CONSTRAINT IF EXISTS "runs_surface_check";
--> statement-breakpoint
ALTER TABLE "app"."runs" ADD CONSTRAINT "runs_surface_check" CHECK (surface IN ('chat','dashboard','drilldown','workflow','builder','certification','mcp','slack','eval','paper'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_papers_user_id" ON "app"."papers" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_papers_session_id" ON "app"."papers" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_papers_org_updated" ON "app"."papers" USING btree ("org_id","updated_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_paper_updates_paper_seq" ON "app"."paper_updates" USING btree ("paper_id","seq");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_paper_updates_org_id" ON "app"."paper_updates" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_paper_versions_paper_created" ON "app"."paper_versions" USING btree ("paper_id","created_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_paper_versions_org_id" ON "app"."paper_versions" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_paper_assets_paper_id" ON "app"."paper_assets" USING btree ("paper_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_paper_assets_org_id" ON "app"."paper_assets" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_artifact_comments_paper" ON "app"."artifact_comments" USING btree ("paper_id");
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['papers', 'paper_updates', 'paper_versions', 'paper_assets'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = t AND policyname = 'org_isolation') THEN
      EXECUTE format(
        'CREATE POLICY "org_isolation" ON "app".%I AS PERMISSIVE FOR ALL '
        'USING ("org_id" = NULLIF(current_setting(''app.org_id'', true), '''')::uuid OR current_setting(''app.org_bypass'', true) = ''on'') '
        'WITH CHECK ("org_id" = NULLIF(current_setting(''app.org_id'', true), '''')::uuid OR current_setting(''app.org_bypass'', true) = ''on'')',
        t
      );
    END IF;
  END LOOP;
END $$;
