-- Per-call audit log for every Anthropic API request we make.
-- Populated by src/lib/db/usage-recorder.ts inside the same transaction that
-- atomically increments runs.{input,output,cache_creation,cache_read}_tokens,
-- so sum(claude_calls.*_tokens) for a run always equals the corresponding
-- runs.*_tokens column. Powers per-source spend breakdowns (e.g. "what fraction
-- of our spend comes from deep_research?") that aren't possible from runs alone.

CREATE TABLE IF NOT EXISTS "app"."claude_calls" (
  "id"                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id"                  uuid REFERENCES "app"."profiles"("id") ON DELETE SET NULL,
  "run_id"                   uuid REFERENCES "app"."runs"("id") ON DELETE CASCADE,
  "source"                   text NOT NULL,
  "model"                    text NOT NULL,
  "input_tokens"             integer NOT NULL DEFAULT 0,
  "output_tokens"            integer NOT NULL DEFAULT 0,
  "cache_creation_tokens"    integer NOT NULL DEFAULT 0,
  "cache_read_tokens"        integer NOT NULL DEFAULT 0,
  "created_at"               timestamp with time zone DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_claude_calls_user_created"
  ON "app"."claude_calls" ("user_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_claude_calls_run"
  ON "app"."claude_calls" ("run_id");

CREATE INDEX IF NOT EXISTS "idx_claude_calls_source_created"
  ON "app"."claude_calls" ("source", "created_at" DESC);
