-- Saved MCP server credentials (reusable across workflows)
CREATE TABLE IF NOT EXISTS app.mcp_connections (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                UUID NOT NULL REFERENCES app.profiles(id) ON DELETE CASCADE,
  name                   TEXT NOT NULL,
  description            TEXT,
  server_url             TEXT NOT NULL,
  transport              TEXT NOT NULL DEFAULT 'sse',
  encrypted_auth_headers JSONB,
  created_at             TIMESTAMPTZ DEFAULT NOW(),
  updated_at             TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (user_id, name)
);
CREATE INDEX IF NOT EXISTS idx_mcp_connections_user_id ON app.mcp_connections(user_id);

-- Workflow definitions (the built agents)
CREATE TABLE IF NOT EXISTS app.workflows (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES app.profiles(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  description   TEXT,
  system_prompt TEXT NOT NULL,
  allowed_tools TEXT[] NOT NULL DEFAULT '{}',
  connection_id UUID REFERENCES app.snowflake_connections(id) ON DELETE SET NULL,
  is_public     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workflows_user_id ON app.workflows(user_id);
CREATE INDEX IF NOT EXISTS idx_workflows_is_public ON app.workflows(is_public);

-- MCP connections attached to a workflow
CREATE TABLE IF NOT EXISTS app.workflow_mcp_connections (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id       UUID NOT NULL REFERENCES app.workflows(id) ON DELETE CASCADE,
  mcp_connection_id UUID NOT NULL REFERENCES app.mcp_connections(id) ON DELETE CASCADE,
  UNIQUE (workflow_id, mcp_connection_id)
);
CREATE INDEX IF NOT EXISTS idx_workflow_mcp_connections_workflow_id ON app.workflow_mcp_connections(workflow_id);

-- Explicit sharing grants
CREATE TABLE IF NOT EXISTS app.workflow_members (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID NOT NULL REFERENCES app.workflows(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES app.profiles(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('owner', 'editor')),
  invited_by  UUID REFERENCES app.profiles(id),
  invited_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (workflow_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_workflow_members_workflow_id ON app.workflow_members(workflow_id);
CREATE INDEX IF NOT EXISTS idx_workflow_members_user_id     ON app.workflow_members(user_id);

-- Tag sessions that belong to a workflow (and builder sessions)
ALTER TABLE app.sessions ADD COLUMN IF NOT EXISTS workflow_id UUID REFERENCES app.workflows(id) ON DELETE SET NULL;
ALTER TABLE app.sessions ADD COLUMN IF NOT EXISTS is_builder  BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_sessions_workflow_id ON app.sessions(workflow_id);
