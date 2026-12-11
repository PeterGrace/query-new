CREATE TABLE IF NOT EXISTS "app"."data_team_request_drafts" (
  "id"              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "run_id"          uuid NOT NULL REFERENCES "app"."runs"("id") ON DELETE CASCADE,
  "user_id"         uuid NOT NULL REFERENCES "app"."profiles"("id") ON DELETE CASCADE,
  "title"           text NOT NULL,
  "description"     text NOT NULL,
  "created_at"      timestamp with time zone DEFAULT now(),
  "expires_at"      timestamp with time zone NOT NULL,
  "consumed_at"     timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "idx_data_team_request_drafts_user_consumed_expires"
  ON "app"."data_team_request_drafts" ("user_id", "consumed_at", "expires_at");
