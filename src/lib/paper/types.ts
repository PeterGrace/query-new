import type { ChartConfig, Label } from '@/types';
import type { StoryBlock } from '@/lib/story/types';

// Browser-safe types shared by the paper editor, its API and the agent tools.

/** ProseMirror JSON, as TipTap's getJSON() returns it. */
export interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  marks?: PMMark[];
  text?: string;
}

export interface PMMark {
  type: string;
  attrs?: Record<string, unknown>;
}

/** A SQL block's result as drawn: rows capped at TABLE_ROW_CAP. */
export interface PaperTableResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated?: boolean;
}

export type DataBlockKind = 'chart' | 'story' | 'table';

export interface DataBlockAttrs {
  kind: DataBlockKind;
  /** chart: ChartConfig; story: StoryBlock; table: PaperTableResult (null until the SQL first runs). */
  payload: ChartConfig | StoryBlock | PaperTableResult | null;
  /** What Refresh re-runs. Null: a snapshot with no single backing query. */
  sql: string | null;
  /** The artifacts row (in the paper's session) the block was saved as. */
  artifactId: string | null;
  sessionId: string | null;
  connectionId: string | null;
  refreshedAt: string | null;
  title: string | null;
  /** Set by docToJSON when the stored payload doesn't fit its kind: drawn and serialized as an unreadable block. */
  unreadable?: boolean;
}

/** A block the agent proposes adding or removing (the `suggestion` attribute). */
export interface SuggestionAttr {
  id: string;
  kind: 'insert' | 'delete';
  author: string;
  runId?: string | null;
}

export interface SuggestionMarkAttrs {
  id: string | null;
  author: string;
  runId: string | null;
}

export type PaperRole = 'owner' | 'editor' | 'viewer';

export interface PaperSummary {
  id: string;
  title: string;
  icon: string | null;
  session_id: string;
  view_access: 'private' | 'org' | 'public';
  edit_access: 'private' | 'org';
  owner: { id: string; email: string | null };
  is_owner: boolean;
  updated_at: string;
  created_at: string;
  excerpt: string;
  /** The org's labels on it; empty for a reader outside the org. */
  labels: Label[];
}

export interface PaperDetail extends PaperSummary {
  role: PaperRole | null;
  can_edit: boolean;
  can_comment: boolean;
  /** Signed in and in the paper's org: may run the agent and refresh data. */
  can_run: boolean;
  /** The viewer's profile id (the client session's user id is not it); null signed out. */
  viewer_id: string | null;
}

/** A paper thread, as the comments API returns it for the paper. */
export interface PaperThreadComment {
  id: string;
  paper_id: string;
  parent_id: string | null;
  user_id: string;
  user_email: string | null;
  author_kind: 'user' | 'agent';
  content: string;
  quoted_text: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A chart or table from the user's chats and dashboards, to copy into a paper (GET /api/papers/insertables). */
export interface Insertable {
  source: 'chat' | 'dashboard';
  id: string;
  title: string;
  from: string;
  kind: DataBlockKind;
  payload: unknown;
  sql: string | null;
  connectionId: string | null;
  created_at: string;
}

/** A Yjs awareness state, as each client publishes it. */
export interface PaperAwarenessUser {
  id: string;
  name: string;
  email: string;
  color: string;
  agent?: boolean;
  status?: string;
}
