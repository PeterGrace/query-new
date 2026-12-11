import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { artifacts, dashboards, messages, papers, sessions } from '@/lib/db/schema';

/** The session a comment's message, artifact or paper belongs to; null when it no longer exists. */
export async function commentSessionId(target: { artifactId: string | null; messageId: string | null; paperId?: string | null }): Promise<string | null> {
  if (target.paperId) {
    // org-scope: as the artifact and message lookups below, by the id of a comment the caller already read in its org.
    const [paper] = await db.select({ sessionId: papers.sessionId }).from(papers).where(eq(papers.id, target.paperId));
    return paper?.sessionId ?? null;
  }
  const table = target.artifactId ? artifacts : messages;
  const id = target.artifactId ?? target.messageId;
  if (!id) return null;
  const [row] = await db.select({ sessionId: table.sessionId }).from(table).where(eq(table.id, id));
  return row?.sessionId ?? null;
}

export interface LinkedCommentTarget {
  id: string;
  artifactId: string | null;
  messageId: string | null;
  paperId?: string | null;
  parentId?: string | null;
}

/**
 * Where a comment is opened in the app: its page, naming the comment so the
 * page opens it (read back by useLinkedComment in @/hooks/useLinkedComment.ts). A paper's
 * thread opens in the comments panel; a message's comments under the message
 * it jumps to (#message-<id>); an artifact's in its document panel.
 */
export async function commentPath(comment: LinkedCommentTarget, sessionId: string, orgId: string): Promise<string> {
  if (comment.paperId) {
    return `/paper/${comment.paperId}?${new URLSearchParams({ thread: comment.parentId ?? comment.id, comment: comment.id })}`;
  }
  const params = new URLSearchParams({ comment: comment.id });
  if (comment.artifactId) params.set('artifact', comment.artifactId);
  if (comment.messageId) params.set('message', comment.messageId);
  return `${await sessionPath(sessionId, orgId)}?${params}${comment.messageId ? `#message-${comment.messageId}` : ''}`;
}

/**
 * Where a session is opened in the app. Dashboard and workflow sessions have
 * their own pages; /chat/[sessionId] would show a bare chat of the same
 * session (as in src/lib/slack/notify-run.ts). Only rows in `orgId`, the
 * session's org, are read.
 */
export async function sessionPath(sessionId: string, orgId: string): Promise<string> {
  const [dashboard] = await db
    .select({ id: dashboards.id })
    .from(dashboards)
    .where(and(eq(dashboards.sessionId, sessionId), eq(dashboards.orgId, orgId)))
    .limit(1);
  if (dashboard) return `/dashboard/${dashboard.id}`;
  const [paper] = await db
    .select({ id: papers.id })
    .from(papers)
    .where(and(eq(papers.sessionId, sessionId), eq(papers.orgId, orgId)))
    .limit(1);
  if (paper) return `/paper/${paper.id}`;
  const [session] = await db
    .select({ workflowId: sessions.workflowId })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.orgId, orgId)));
  return session?.workflowId ? `/workflows/${session.workflowId}/${sessionId}` : `/chat/${sessionId}`;
}
