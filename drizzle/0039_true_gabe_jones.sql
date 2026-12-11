-- Fast default (metadata-only on PG11+) so existing rows get a value without a
-- table rewrite. The DB keeps DEFAULT 'chat' so old binaries and rollbacks can
-- still insert during a rolling deploy. The app never relies on it: schema.ts
-- declares no default, so Drizzle's insert type requires surface.
ALTER TABLE "app"."runs" ADD COLUMN "surface" text DEFAULT 'chat' NOT NULL;--> statement-breakpoint
-- Backfill by inference, most specific first. Each step only touches rows
-- still at 'chat', so the first matching rule wins.
UPDATE "app"."runs" r SET "surface" = 'mcp'
  WHERE EXISTS (SELECT 1 FROM "app"."mcp_audit_log" a WHERE a."run_id" = r."id" AND a."tool_name" = 'run_analysis');--> statement-breakpoint
UPDATE "app"."runs" r SET "surface" = 'certification'
  WHERE r."surface" = 'chat'
    AND EXISTS (SELECT 1 FROM "app"."dashboard_certification_reviews" c WHERE c."run_id" = r."id");--> statement-breakpoint
UPDATE "app"."runs" r SET "surface" = 'eval'
  FROM "app"."profiles" p
  WHERE r."surface" = 'chat' AND p."id" = r."user_id" AND p."email" LIKE 'eval+%';--> statement-breakpoint
UPDATE "app"."runs" r SET "surface" = 'builder'
  FROM "app"."sessions" s
  WHERE r."surface" = 'chat' AND s."id" = r."session_id" AND s."is_builder" = true;--> statement-breakpoint
UPDATE "app"."runs" r SET "surface" = 'workflow'
  FROM "app"."sessions" s
  WHERE r."surface" = 'chat' AND s."id" = r."session_id"
    AND (r."workflow_id" IS NOT NULL OR s."workflow_id" IS NOT NULL);--> statement-breakpoint
UPDATE "app"."runs" r SET "surface" = 'slack'
  WHERE r."surface" = 'chat'
    AND EXISTS (SELECT 1 FROM "app"."slack_thread_sessions" t WHERE t."session_id" = r."session_id");--> statement-breakpoint
-- Same signal startNextQueuedRun uses: the session's first message carries
-- dashboard_drilldown_source. The first message is found once per session with
-- a narrow DISTINCT ON (no metadata in the sort), and metadata is read only for
-- that one row: this whole migration holds an exclusive lock on runs.
UPDATE "app"."runs" r SET "surface" = 'drilldown'
  FROM (
    SELECT DISTINCT ON (m."session_id") m."session_id", m."id"
    FROM "app"."messages" m
    WHERE m."session_id" IN (SELECT "session_id" FROM "app"."runs" WHERE "surface" = 'chat')
    ORDER BY m."session_id", m."created_at" ASC
  ) f
  JOIN "app"."messages" fm ON fm."id" = f."id"
  WHERE r."surface" = 'chat' AND r."session_id" = f."session_id"
    AND fm."metadata" ? 'dashboard_drilldown_source';--> statement-breakpoint
UPDATE "app"."runs" r SET "surface" = 'dashboard'
  WHERE r."surface" = 'chat' AND r."dashboard_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."runs" ADD CONSTRAINT "runs_surface_check" CHECK (surface IN ('chat','dashboard','drilldown','workflow','builder','certification','mcp','slack','eval'));--> statement-breakpoint
CREATE INDEX "idx_runs_surface_created" ON "app"."runs" USING btree ("surface","created_at");
