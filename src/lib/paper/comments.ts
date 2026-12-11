import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '@/lib/db';
import { artifactComments, profiles } from '@/lib/db/schema';
import { notifyCommentMentions } from '@/lib/comments/notify-mentions';
import { notifyThreadComment } from '@/lib/comments/notify-thread';
import { notifyPaper } from './sync';
import { ASSISTANT_MENTION_RE } from './assistant';
import { isUuid } from './ids';
import type { PaperThreadComment } from './types';

// Paper threads live in artifact_comments with paper_id set. The thread's
// top-level comment id is the threadId of the `comment` mark around the text
// it was started on (set by the server once the row exists), so the anchor
// moves with edits; quoted_text is what to show once that text is deleted.

export const MAX_COMMENT_CHARS = 10_000;

/** "@query" asks the agent to act on the thread (not an email mention). */
export function mentionsAgent(content: string): boolean {
  return ASSISTANT_MENTION_RE.test(content);
}

type CommentRow = typeof artifactComments.$inferSelect;

function toJSON(row: CommentRow, email: string | null): PaperThreadComment {
  return {
    id: row.id,
    paper_id: row.paperId!,
    parent_id: row.parentId,
    user_id: row.userId,
    user_email: email,
    author_kind: row.authorKind === 'agent' ? 'agent' : 'user',
    content: row.content,
    quoted_text: row.quotedText,
    resolved_at: row.resolvedAt?.toISOString() ?? null,
    resolved_by: row.resolvedBy,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

export async function listPaperComments(paperId: string): Promise<PaperThreadComment[]> {
  const rows = await db
    .select({ c: artifactComments, email: profiles.email })
    .from(artifactComments)
    .leftJoin(profiles, eq(profiles.id, artifactComments.userId))
    .where(eq(artifactComments.paperId, paperId))
    .orderBy(asc(artifactComments.createdAt));
  return rows.map((r) => toJSON(r.c, r.email));
}

export async function getPaperComment(paperId: string, commentId: string): Promise<CommentRow | null> {
  if (!isUuid(commentId)) return null;
  const [row] = await db
    .select()
    .from(artifactComments)
    .where(and(eq(artifactComments.id, commentId), eq(artifactComments.paperId, paperId)));
  return row ?? null;
}

export type CreateCommentResult = { ok: true; comment: PaperThreadComment } | { ok: false; status: number; error: string };

export async function createPaperComment(input: {
  paperId: string;
  orgId: string;
  author: { id: string; email: string };
  content: string;
  quotedText?: string | null;
  parentId?: string | null;
  authorKind?: 'user' | 'agent';
  runId?: string | null;
  /** The host it was posted on, for the Slack DM's link. */
  appUrl?: string;
}): Promise<CreateCommentResult> {
  const content = input.content.trim();
  if (!content) return { ok: false, status: 400, error: 'Comment is empty' };
  if (content.length > MAX_COMMENT_CHARS) return { ok: false, status: 400, error: 'Comment is too long' };
  if (input.parentId && !isUuid(input.parentId)) return { ok: false, status: 404, error: 'Thread not found' };

  const row = await db.transaction(async (tx) => {
    if (input.parentId) {
      // Locked so a resolve can't land between the check and the reply.
      const [parent] = await tx
        .select({ id: artifactComments.id, parentId: artifactComments.parentId, resolvedAt: artifactComments.resolvedAt })
        .from(artifactComments)
        .where(and(eq(artifactComments.id, input.parentId), eq(artifactComments.paperId, input.paperId)))
        .for('update');
      if (!parent || parent.parentId) return { error: 'Thread not found', status: 404 } as const;
      if (parent.resolvedAt) return { error: 'This thread is resolved; reopen it to reply', status: 409 } as const;
    }
    const [created] = await tx
      .insert(artifactComments)
      .values({
        paperId: input.paperId,
        userId: input.author.id,
        content,
        parentId: input.parentId ?? null,
        quotedText: input.parentId ? null : (input.quotedText?.slice(0, 500) ?? null),
        authorKind: input.authorKind ?? 'user',
        runId: input.runId ?? null,
      })
      .returning();
    return created;
  });
  if ('error' in row) return { ok: false, status: row.status, error: row.error };

  await notifyPaper({ paperId: input.paperId, kind: 'comments' });
  const posted = { id: row.id, artifactId: null, messageId: null, paperId: input.paperId, parentId: row.parentId, content: row.content };
  if (input.authorKind !== 'agent') {
    void notifyCommentMentions({ comment: posted, author: input.author, orgId: input.orgId, appUrl: input.appUrl });
  }
  // The agent's replies too: they notify the person who asked for them.
  void notifyThreadComment({
    comment: { ...posted, authorKind: row.authorKind },
    author: input.author,
    orgId: input.orgId,
    appUrl: input.appUrl,
  });
  return { ok: true, comment: toJSON(row, input.author.email) };
}

export async function updatePaperComment(paperId: string, commentId: string, content: string, author: { id: string; email: string }, orgId: string, appUrl?: string) {
  const previous = await getPaperComment(paperId, commentId);
  if (!previous) return null;
  const [row] = await db
    .update(artifactComments)
    .set({ content: content.trim(), updatedAt: new Date() })
    .where(and(eq(artifactComments.id, commentId), eq(artifactComments.paperId, paperId)))
    .returning();
  await notifyPaper({ paperId, kind: 'comments' });
  void notifyCommentMentions({
    comment: { id: row.id, artifactId: null, messageId: null, paperId, parentId: row.parentId, content: row.content },
    author,
    orgId,
    previousContent: previous.content,
    appUrl,
  });
  return toJSON(row, author.email);
}

export async function deletePaperComment(paperId: string, commentId: string): Promise<void> {
  // Replies go with their thread, in one transaction under the lock a reply
  // takes on its thread (createPaperComment): a reply committed meanwhile is
  // deleted with it, and one after finds no thread. parent_id has no foreign key.
  await db.transaction(async (tx) => {
    await tx
      .select({ id: artifactComments.id })
      .from(artifactComments)
      .where(and(eq(artifactComments.paperId, paperId), eq(artifactComments.id, commentId)))
      .for('update');
    await tx.delete(artifactComments).where(and(eq(artifactComments.paperId, paperId), eq(artifactComments.parentId, commentId)));
    await tx.delete(artifactComments).where(and(eq(artifactComments.paperId, paperId), eq(artifactComments.id, commentId)));
  });
  await notifyPaper({ paperId, kind: 'comments' });
}

export async function setThreadResolved(paperId: string, commentId: string, userId: string, resolved: boolean): Promise<boolean> {
  const rows = await db
    .update(artifactComments)
    .set(resolved ? { resolvedAt: new Date(), resolvedBy: userId } : { resolvedAt: null, resolvedBy: null })
    .where(and(eq(artifactComments.id, commentId), eq(artifactComments.paperId, paperId), isNull(artifactComments.parentId)))
    .returning({ id: artifactComments.id });
  if (rows.length > 0) await notifyPaper({ paperId, kind: 'comments' });
  return rows.length > 0;
}
