-- Pre-added members (org_invites) and removed users (profiles.removed_at)
-- (DAT-1295). Idempotent so a database that already ran it (the shared preview
-- DB) sees no-ops.
CREATE TABLE IF NOT EXISTS "app"."org_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"invited_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"token_hash" text,
	CONSTRAINT "org_invites_invited_by_profiles_id_fk" FOREIGN KEY ("invited_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "org_invites_role_check" CHECK (role IN ('owner','admin','member')),
	CONSTRAINT "org_invites_status_check" CHECK (status IN ('pending','accepted','revoked','expired')),
	CONSTRAINT "org_invites_email_lower_check" CHECK (email = lower(email))
);
--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN IF NOT EXISTS "removed_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "org_invites_pending_email_key" ON "app"."org_invites" USING btree ("org_id","email") WHERE "app"."org_invites"."status" = 'pending';
