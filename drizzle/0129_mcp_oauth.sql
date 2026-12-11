-- OAuth for the remote MCP server (DAT-2160, src/lib/mcp-server/oauth/): Claude's
-- web, desktop and mobile apps sign each user in, instead of everyone pasting
-- one person's personal token into a shared connector. A grant is an
-- api_tokens row with the new oauth_client_* / expires_at / refresh_* columns
-- set; personal tokens leave them null. oauth_authorization_codes holds the
-- short-lived codes /oauth/authorize hands out, and oauth_refresh_token_history
-- the refresh tokens a grant rotated away from, for reuse detection. The
-- org_isolation policies are the same as drizzle/0075_rls_policies.sql's and,
-- like those, inert until RLS is enabled on the tables.
--
-- Older builds never read the new tables, and their queries on api_tokens name
-- their columns, so the added nullable columns are invisible to them. An older
-- build does not check expires_at, though: during a rollback an expired OAuth
-- access token keeps working until its grant is revoked.
--
-- api_tokens is small (at most 10 live personal tokens and 10 grants per user
-- and org), so its unique index is built in place, not CONCURRENTLY.
--
-- Safe to re-run: IF NOT EXISTS, and the constraints and policies are guarded.
CREATE TABLE IF NOT EXISTS "app"."oauth_authorization_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"client_hash" text NOT NULL,
	"client_name" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"code_challenge" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"token_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app"."oauth_refresh_token_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"token_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"rotated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."api_tokens" ADD COLUMN IF NOT EXISTS "oauth_client_name" text;
--> statement-breakpoint
ALTER TABLE "app"."api_tokens" ADD COLUMN IF NOT EXISTS "oauth_client_hash" text;
--> statement-breakpoint
ALTER TABLE "app"."api_tokens" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "app"."api_tokens" ADD COLUMN IF NOT EXISTS "refresh_token_hash" text;
--> statement-breakpoint
ALTER TABLE "app"."api_tokens" ADD COLUMN IF NOT EXISTS "refresh_expires_at" timestamp with time zone;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "app"."api_tokens"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."oauth_refresh_token_history" ADD CONSTRAINT "oauth_refresh_token_history_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."oauth_refresh_token_history" ADD CONSTRAINT "oauth_refresh_token_history_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "app"."api_tokens"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_authorization_codes_code_hash_key" ON "app"."oauth_authorization_codes" USING btree ("code_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_oauth_authorization_codes_user_expires" ON "app"."oauth_authorization_codes" USING btree ("user_id","expires_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_refresh_token_history_token_hash_key" ON "app"."oauth_refresh_token_history" USING btree ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_oauth_refresh_token_history_token_rotated" ON "app"."oauth_refresh_token_history" USING btree ("token_id","rotated_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "api_tokens_refresh_token_hash_key" ON "app"."api_tokens" USING btree ("refresh_token_hash");
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'oauth_authorization_codes' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."oauth_authorization_codes" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'oauth_refresh_token_history' AND policyname = 'org_isolation') THEN
    CREATE POLICY "org_isolation" ON "app"."oauth_refresh_token_history" AS PERMISSIVE FOR ALL
      USING ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on')
      WITH CHECK ("org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid OR current_setting('app.org_bypass', true) = 'on');
  END IF;
END $$;
