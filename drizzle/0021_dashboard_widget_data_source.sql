-- Unified, non-Snowflake data source for dashboard widgets.
-- NULL = legacy Snowflake widget (refreshes via the query/query_params columns).
-- A JSON object describes how a tool-backed widget (AWS spend, Mintlify, Front,
-- Supabase) refreshes and how dashboard filters bind to it:
--   { "kind": "tool", "tool": "get_aws_claude_spend", "args": { ... },
--     "argBindings": { "<toolArg>": "<filterParam>" },
--     "postFilters": [ { "column": "...", "param": "...", "op": "eq" } ] }
-- See src/lib/dashboards/data-sources/ for the adapter registry and refresh path.

ALTER TABLE "app"."dashboard_widgets"
  ADD COLUMN IF NOT EXISTS "data_source" jsonb;
