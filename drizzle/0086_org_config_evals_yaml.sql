-- evals.yaml, the org's eval cases, as a fourth org config file (DAT-1517).
-- A constant default: catalog-only, no table rewrite. Safe to re-run.
ALTER TABLE "app"."org_config_versions" ADD COLUMN IF NOT EXISTS "evals_yaml" text DEFAULT '' NOT NULL;
