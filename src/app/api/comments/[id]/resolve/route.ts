import { NextRequest, NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { artifactComments, profiles } from '@/lib/db/schema';
import { mapComment } from '@/lib/comments/map';
import { canResolveThread } from '@/lib/comments/resolution';
import { commentSessionId } from '@/lib/comments/target';
import { getSessionAccess } from '@/lib/sessions/access';

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/comments/[id]/resolve — resolve a thread. */
export async function POST(_req: NextRequest, { params }: RouteParams) {
  return setResolved((await params).id, true);
}

/** DELETE /api/comments/[id]/resolve — reopen a resolved thread. */
export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  return setResolved((await params).id, false);
}

async function setResolved(commentId: string, resolved: boolean) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);

  const [comment] = await db
    .select({
      userId: artifactComments.userId,
      parentId: artifactComments.parentId,
      artifactId: artifactComments.artifactId,
      messageId: artifactComments.messageId,
    })
    .from(artifactComments)
    .where(eq(artifactComments.id, commentId));

  const sessionId = comment ? await commentSessionId(comment) : null;
  const access = sessionId ? await getSessionAccess(sessionId, user.id, orgId) : null;
  // Not found rather than forbidden when the caller can't see the session, so
  // ids of comments in private sessions aren't confirmed.
  if (!comment || !access?.canView) {
    return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
  }
  if (comment.parentId) {
    return NextResponse.json({ error: 'Only a thread can be resolved, not a reply' }, { status: 400 });
  }
  if (!canResolveThread(access, comment.userId, user.id)) {
    return NextResponse.json(
      { error: 'Only the author or someone who can edit this chat can resolve this thread' },
      { status: 403 },
    );
  }

  // Resolving an already resolved thread keeps who resolved it first and when.
  const [updated] = resolved
    // org-scope: the thread read above by its id, in a session the caller can view (getSessionAccess in their org).
    ? await db
        .update(artifactComments)
        .set({ resolvedAt: new Date(), resolvedBy: user.id })
        .where(and(eq(artifactComments.id, commentId), isNull(artifactComments.resolvedAt)))
        .returning()
    // org-scope: as above, the thread whose session the caller can view.
    : await db
        .update(artifactComments)
        .set({ resolvedAt: null, resolvedBy: null })
        .where(eq(artifactComments.id, commentId))
        .returning();

  const [row] = updated ? [updated] : await db.select().from(artifactComments).where(eq(artifactComments.id, commentId));
  if (!row) return NextResponse.json({ error: 'Comment not found' }, { status: 404 });

  const [resolver] = row.resolvedBy
    ? await db.select({ email: profiles.email }).from(profiles).where(eq(profiles.id, row.resolvedBy))
    : [];

  return NextResponse.json({
    comment: { ...mapComment(row), resolved_by_email: resolver?.email ?? undefined },
  });
}
