-- Refresh drafts (DAT-1298): a draft is either a first onboarding draft or a
-- refresh proposing only what the stored config lacks. Existing rows were all
-- onboarding drafts. Idempotent, as the shared preview DB may have run it.
ALTER TABLE "app"."org_config_drafts" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'onboarding' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."org_config_drafts" ADD COLUMN IF NOT EXISTS "source" jsonb;