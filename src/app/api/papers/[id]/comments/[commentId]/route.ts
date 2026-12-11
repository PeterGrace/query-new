import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { loadOwnOrgPaper } from '@/lib/paper/access';
import { deletePaperComment, getPaperComment, MAX_COMMENT_CHARS, updatePaperComment } from '@/lib/paper/comments';
import { getTrustedRequestAppUrlFrom } from '@/lib/request-url';
import { mutatePaper } from '@/lib/paper/edit';
import { unmarkThread } from '@/lib/paper/comment-anchor';
import { PaperTooLargeError } from '@/lib/paper/sync';

type Params = { params: Promise<{ id: string; commentId: string }> };

async function load(params: Params['params']) {
  const { id, commentId } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;
  const orgId = await resolveOrgId(user);
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded?.access.canComment) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) } as const;
  const comment = await getPaperComment(id, commentId);
  if (!comment) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) } as const;
  return { id, commentId, user, orgId, loaded, comment } as const;
}

/** PATCH { content }: the author edits their own comment. */
export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await load(params);
  if ('error' in ctx) return ctx.error;
  if (ctx.comment.userId !== ctx.user.id || ctx.comment.authorKind === 'agent') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { content?: unknown } | null;
  const content = typeof body?.content === 'string' ? body.content.trim() : '';
  if (!content || content.length > MAX_COMMENT_CHARS) return NextResponse.json({ error: 'Expected { content }' }, { status: 400 });
  const comment = await updatePaperComment(ctx.id, ctx.commentId, content, { id: ctx.user.id, email: ctx.user.email }, ctx.orgId, getTrustedRequestAppUrlFrom(request));
  return NextResponse.json({ comment });
}

/**
 * Takes a deleted thread's mark off its text, as anchorThread put it there:
 * otherwise the text stays highlighted and opens a thread that's gone. At the
 * paper's size cap the mark stays.
 */
async function unanchorThread(paper: { id: string; orgId: string }, threadId: string, author: { id: string; email: string }): Promise<void> {
  try {
    await mutatePaper({ paperId: paper.id, orgId: paper.orgId, mode: 'direct', author: author.email, userId: author.id, clientId: `comment:${threadId}` }, (doc) => unmarkThread(doc, threadId));
  } catch (err) {
    if (!(err instanceof PaperTooLargeError)) console.error(`[paper-comments] could not unanchor thread ${threadId}:`, err);
  }
}

/** DELETE: the author, or an editor (agent comments are anyone's to clear). */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const ctx = await load(params);
  if ('error' in ctx) return ctx.error;
  const isAuthor = ctx.comment.userId === ctx.user.id && ctx.comment.authorKind !== 'agent';
  if (!isAuthor && !ctx.loaded.access.canEdit) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  await deletePaperComment(ctx.id, ctx.commentId);
  if (!ctx.comment.parentId) await unanchorThread(ctx.loaded.paper, ctx.commentId, { id: ctx.user.id, email: ctx.user.email });
  return NextResponse.json({ success: true });
}
