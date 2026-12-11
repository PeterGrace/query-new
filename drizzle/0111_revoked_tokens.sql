-- Revoked tokens (DAT-1837, src/lib/auth/revoked-tokens.ts): a signed-out
-- session's sid, so its streams in other tabs end at their next recheck.
-- Deployment-level, no org_id and no policy, like auth_verification_tokens:
-- sign-out runs in no org scope. A new table older builds never read or write.
-- Safe to re-run: IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS "app"."revoked_tokens" (
	"kind" text NOT NULL,
	"token_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "revoked_tokens_kind_token_id_pk" PRIMARY KEY("kind","token_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_revoked_tokens_expires_at" ON "app"."revoked_tokens" USING btree ("expires_at");
