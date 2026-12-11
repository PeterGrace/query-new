-- migrate:per-statement
-- The daily totals of the retention purge keep the connection (DAT-1654): since
-- DAT-1628 each query history row records the connection it ran on, and the
-- purge now sums its rows per org, day and connection, so usage per connection
-- (W.12) still counts a purged day. The empty string stands for null in query
-- history: rows logged before connections were recorded, and every total
-- summed before this.
--
-- The primary key becomes (org_id, day, connection_id), so the table keeps a
-- real key: a publication needs it as the replica identity for UPDATE and
-- DELETE (a unique index on an expression cannot be one). PostgreSQL 12+.
--
-- Starting states: the (org_id, day) key of main; or an earlier version of this
-- migration (same tag, older journal `when`) on a shared database: a nullable
-- connection_id and no primary key, with a unique constraint (NULLS NOT
-- DISTINCT) or a unique expression index on coalesce(connection_id, empty).
--
-- Builds running while this migrates (each step commits on its own):
-- 1-3  Old builds work (their rows get the empty string). A new build
--      (deployed after the migration) would fail until the index of step 3
--      exists (42P10), and until step 4 a batch with a second connection on
--      one org and day fails on the old key (23505); either deletes nothing
--      and is retried.
-- 4    The key swap, one transaction. From its commit until the last old pod
--      stops, the purge of an old build fails at warehouse_query_log for every
--      org (its ON CONFLICT (org_id, day) has no matching key: 42P10, at plan
--      time), deleting nothing; the later tables of the org wait for the next
--      pass, and a pass of a new build purges those rows. Readers sum per org
--      and are unchanged.
-- On the earlier-version states, the purges of old builds already fail; the
-- purge of a build of that version fails from step 2 (null connection_id)
-- until replaced; and the table has no key until step 4, so a publication
-- refuses its UPDATE and DELETE until then, as it did before (step 2 excepted).
--
-- Safe to re-run: each step checks first, and an INVALID index left by an
-- interrupted build is dropped by the migrator before the retry.
--
-- 1. Catalog only (a constant default): no table rewrite or scan.
ALTER TABLE "app"."warehouse_query_daily_usage" ADD COLUMN IF NOT EXISTS "connection_id" text DEFAULT '' NOT NULL;
--> statement-breakpoint
-- 2. Earlier versions only (nullable column). SET DEFAULT takes the table lock
-- first, so no null lands between the backfill and SET NOT NULL. The table is
-- small (two months of daily totals per org), so its scan is short. Those
-- versions dropped the primary key, so a publication refuses the backfill
-- UPDATE: a full-row replica identity for this transaction only, when the
-- identity is the default (an explicit one is left as it is).
DO $$
DECLARE
  no_identity boolean;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid = '"app"."warehouse_query_daily_usage"'::regclass
      AND attname = 'connection_id' AND NOT attnotnull AND NOT attisdropped
  ) THEN
    ALTER TABLE "app"."warehouse_query_daily_usage" ALTER COLUMN "connection_id" SET DEFAULT '';
    SELECT c.relreplident = 'd' AND NOT EXISTS (SELECT 1 FROM pg_constraint p WHERE p.conrelid = c.oid AND p.contype = 'p')
      INTO no_identity FROM pg_class c WHERE c.oid = '"app"."warehouse_query_daily_usage"'::regclass;
    IF no_identity THEN
      ALTER TABLE "app"."warehouse_query_daily_usage" REPLICA IDENTITY FULL;
    END IF;
    UPDATE "app"."warehouse_query_daily_usage" SET "connection_id" = '' WHERE "connection_id" IS NULL;
    IF no_identity THEN
      ALTER TABLE "app"."warehouse_query_daily_usage" REPLICA IDENTITY DEFAULT;
    END IF;
    ALTER TABLE "app"."warehouse_query_daily_usage" ALTER COLUMN "connection_id" SET NOT NULL;
  END IF;
END $$;
--> statement-breakpoint
-- 3. Built without blocking writes. Unique: rows are unique on (org_id, day), or
-- on the key of the earlier versions, which the backfill maps one-to-one.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "warehouse_query_daily_usage_org_id_day_connection_id_pk" ON "app"."warehouse_query_daily_usage" USING btree ("org_id","day","connection_id");
--> statement-breakpoint
-- 4. Catalog only under a brief lock (no scan: the columns are already not null).
-- One transaction, so the table never commits without a primary key.
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = '"app"."warehouse_query_daily_usage"'::regclass
      AND conname = 'warehouse_query_daily_usage_org_id_day_connection_id_pk' AND contype = 'p'
  ) THEN
    ALTER TABLE "app"."warehouse_query_daily_usage" DROP CONSTRAINT IF EXISTS "warehouse_query_daily_usage_org_id_day_pk";
    ALTER TABLE "app"."warehouse_query_daily_usage" ADD CONSTRAINT "warehouse_query_daily_usage_org_id_day_connection_id_pk" PRIMARY KEY USING INDEX "warehouse_query_daily_usage_org_id_day_connection_id_pk";
  END IF;
END $$;
--> statement-breakpoint
-- 5. The keys of the earlier versions: a unique constraint, or a unique index.
ALTER TABLE "app"."warehouse_query_daily_usage" DROP CONSTRAINT IF EXISTS "warehouse_query_daily_usage_org_day_connection_key";
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "app"."warehouse_query_daily_usage_org_day_connection_key";
