-- migrate:per-statement
-- The retention purge finds the eval sessions of one org by their eval runs
-- (DAT-1525). On idx_runs_surface_created, org_id is only a filter: the pass of
-- each org would read the eval runs of every org past its cutoff. Partial, so it holds
-- the eval runs only.
--
-- CONCURRENTLY, so building it never blocks reads or writes: the migrator runs
-- it outside a transaction and drops an INVALID leftover from an interrupted
-- build before retrying (scripts/migrate.mjs). Idempotent: IF NOT EXISTS.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_runs_org_eval_created" ON "app"."runs" USING btree ("org_id","created_at") WHERE surface = 'eval';
