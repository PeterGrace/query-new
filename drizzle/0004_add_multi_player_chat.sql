-- Add is_public flag to sessions
ALTER TABLE app.sessions ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT FALSE;

-- Add created_by_user_id to messages for sender attribution
ALTER TABLE app.messages ADD COLUMN IF NOT EXISTS created_by_user_id UUID REFERENCES app.profiles(id);

-- Add message_id to runs for queue replay
ALTER TABLE app.runs ADD COLUMN IF NOT EXISTS message_id UUID REFERENCES app.messages(id);

-- Create session_members table
CREATE TABLE IF NOT EXISTS app.session_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES app.sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  invited_by UUID REFERENCES app.profiles(id),
  invited_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  accepted_at TIMESTAMP WITH TIME ZONE,
  CONSTRAINT session_members_session_user_key UNIQUE (session_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_session_members_session_id ON app.session_members(session_id);
CREATE INDEX IF NOT EXISTS idx_session_members_user_id ON app.session_members(user_id);
