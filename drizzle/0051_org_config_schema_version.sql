-- Rows saved before this column existed were all written under schema 1.
ALTER TABLE "app"."org_config_versions" ADD COLUMN IF NOT EXISTS "schema_version" integer DEFAULT 1 NOT NULL;