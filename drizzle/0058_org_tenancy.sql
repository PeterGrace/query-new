-- migrate:per-statement
-- Organizations, memberships and domains (DAT-1261, Project 11.1). Additive
-- only, and idempotent so a database that already ran it (the shared preview
-- DB) sees no-ops. Per statement (scripts/migrate.mjs): its foreign keys lock
-- profiles and org_invites, which app transactions write together with other
-- tables, so no lock is held past its own statement. Builds that don't know
-- about orgs keep working against it:
-- the new org_id columns default to the one org seeded here, and the existing
-- unique keys (org_config_versions.version, org_secrets.name) are unchanged.
CREATE TABLE IF NOT EXISTS "app"."organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_slug_key" UNIQUE("slug"),
	CONSTRAINT "organizations_slug_check" CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
	CONSTRAINT "organizations_status_check" CHECK (status IN ('active','suspended'))
);
--> statement-breakpoint
-- The one org of a single-tenant install (SINGLE_ORG_ID in src/lib/db/schema.ts),
-- before any foreign key points at it.
INSERT INTO "app"."organizations" ("id", "slug", "name")
VALUES ('00000000-0000-0000-0000-000000000001', 'default', 'Default organization')
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app"."org_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_memberships_org_profile_key" UNIQUE("org_id","profile_id"),
	CONSTRAINT "org_memberships_role_check" CHECK (role IN ('owner','admin','member'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app"."org_domains" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"domain" text NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_domains_org_domain_key" UNIQUE("org_id","domain"),
	CONSTRAINT "org_domains_domain_lower_check" CHECK (domain = lower(domain))
);
--> statement-breakpoint
ALTER TABLE "app"."org_config_versions" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."org_secrets" ADD COLUMN IF NOT EXISTS "org_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."organizations"
    ADD CONSTRAINT "organizations_created_by_profiles_id_fk"
    FOREIGN KEY ("created_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."org_memberships"
    ADD CONSTRAINT "org_memberships_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."org_memberships"
    ADD CONSTRAINT "org_memberships_profile_id_profiles_id_fk"
    FOREIGN KEY ("profile_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."org_domains"
    ADD CONSTRAINT "org_domains_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."org_config_versions"
    ADD CONSTRAINT "org_config_versions_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."org_secrets"
    ADD CONSTRAINT "org_secrets_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."org_invites"
    ADD CONSTRAINT "org_invites_org_id_organizations_id_fk"
    FOREIGN KEY ("org_id") REFERENCES "app"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "org_domains_verified_domain_key" ON "app"."org_domains" USING btree ("domain") WHERE "app"."org_domains"."verified_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_org_domains_domain" ON "app"."org_domains" USING btree ("domain");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_org_memberships_profile" ON "app"."org_memberships" USING btree ("profile_id");
