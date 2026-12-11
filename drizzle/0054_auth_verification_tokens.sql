-- Email sign-in links (DAT-1293). token_hash is Auth.js's hash of the link's token, never the token.
CREATE TABLE IF NOT EXISTS "app"."auth_verification_tokens" (
	"identifier" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires" timestamp with time zone NOT NULL,
	CONSTRAINT "auth_verification_tokens_identifier_token_hash_pk" PRIMARY KEY("identifier","token_hash")
);
