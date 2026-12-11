-- audit_events.created_at is when the row is written, not when its
-- transaction began (DAT-1453). Account deletion rewrites the audit rows
-- created by the end of its transaction (src/lib/roles/account-deletion.ts);
-- an invite of the same email that began before then and waited on the
-- deletion's role lock wrote its row after the deletion committed, yet with an
-- earlier now(), so the rewrite took the new invitee's row.
--
-- Only the default changes: catalog-only, no table rewrite. Safe to re-run.
ALTER TABLE "app"."audit_events" ALTER COLUMN "created_at" SET DEFAULT clock_timestamp();
