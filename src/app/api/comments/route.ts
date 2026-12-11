import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { artifactComments, profiles } from '@/lib/db/schema';
import { eq, and, asc, inArray, isNull } from 'drizzle-orm';
import { mapComment } from '@/lib/comments/map';
import { notifyCommentMentions } from '@/lib/comments/notify-mentions';
import { notifyThreadComment } from '@/lib/comments/notify-thread';
import { canResolveThread } from '@/lib/comments/resolution';
import { commentSessionId } from '@/lib/comments/target';
import { getSessionAccess } from '@/lib/sessions/access';
import { getTrustedRequestAppUrlFrom } from '@/lib/request-url';
import { canViewCommentTarget } from '@/lib/sessions/comment-target';

/**
 * The caller's own comment, if they can still view the session it hangs off:
 * edit and delete are refused once access is gone (removed from the session,
 * share link revoked), like reading and posting.
 */
async function ownCommentStillVisible(commentId: string, userId: string, orgId: string, shareId: unknown) {
  const [comment] = await db
    .select({ artifactId: artifactComments.artifactId, messageId: artifactComments.messageId })
    .from(artifactComments)
    .where(and(eq(artifactComments.id, commentId), eq(artifactComments.userId, userId)));
  return !!comment && (await canViewCommentTarget({ ...comment, shareId }, userId, orgId));
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const artifactId = searchParams.get('artifactId');
  const messageId = searchParams.get('messageId');
  const shareId = searchParams.get('shareId');

  if (!artifactId && !messageId) {
    return NextResponse.json({ error: 'artifactId or messageId is required' }, { status: 400 });
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  if (!(await canViewCommentTarget({ artifactId, messageId, shareId }, user.id, orgId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const condition = artifactId
    ? eq(artifactComments.artifactId, artifactId)
    : eq(artifactComments.messageId, messageId!);

  const comments = await db
    .select()
    .from(artifactComments)
    .where(condition)
    .orderBy(asc(artifactComments.createdAt));

  // Fetch user emails (authors and resolvers) from profiles
  const userIds = [
    ...new Set(comments.flatMap((c) => (c.resolvedBy ? [c.userId, c.resolvedBy] : [c.userId]))),
  ];
  let emailMap = new Map<string, string | null>();
  if (userIds.length > 0) {
    const profileRows = await db
      .select({ id: profiles.id, email: profiles.email })
      .from(profiles)
      .where(inArray(profiles.id, userIds));
    emailMap = new Map(profileRows.map((p) => [p.id, p.email]));
  }

  // Attach emails and nest replies under parents. can_edit is decided here,
  // by profile id as PATCH and DELETE check it: the client's session id is the
  // email for dev-credentials sign-ins, so it can't be compared with user_id.
  const commentsWithEmail = comments.map((c) => ({
    ...mapComment(c),
    user_email: emailMap.get(c.userId) || undefined,
    resolved_by_email: (c.resolvedBy && emailMap.get(c.resolvedBy)) || undefined,
    can_edit: c.userId === user.id,
  }));

  const topLevel = commentsWithEmail.filter((c) => !c.parent_id);
  const replies = commentsWithEmail.filter((c) => c.parent_id);

  const sessionId = topLevel.length > 0 ? await commentSessionId({ artifactId, messageId }) : null;
  const access = sessionId ? await getSessionAccess(sessionId, user.id, orgId) : null;

  const nested = topLevel.map((comment) => ({
    ...comment,
    can_resolve: canResolveThread(access, comment.user_id, user.id),
    replies: replies.filter((r) => r.parent_id === comment.id),
  }));

  return NextResponse.json({ comments: nested });
}

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const body = await request.json();
  const { artifactId, messageId, content, parentId, shareId } = body;

  if ((!artifactId && !messageId) || !content) {
    return NextResponse.json({ error: '(artifactId or messageId) and content are required' }, { status: 400 });
  }

  if (content.length > 2000) {
    return NextResponse.json({ error: 'Content must be 2000 characters or less' }, { status: 400 });
  }

  if (!(await canViewCommentTarget({ artifactId, messageId, shareId }, user.id, orgId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // The parent row stays locked until the reply is in, so a resolve racing
  // this request either waits for the reply or makes it answer 409.
  const saved = await db.transaction(async (tx) => {
    // If replying, verify parent is a top-level comment (enforce 1-level max)
    // on the same target: a reply is shown wherever its parent is.
    if (parentId) {
      const [parent] = await tx
        .select({
          parentId: artifactComments.parentId,
          artifactId: artifactComments.artifactId,
          messageId: artifactComments.messageId,
          resolvedAt: artifactComments.resolvedAt,
        })
        .from(artifactComments)
        .where(eq(artifactComments.id, parentId))
        .for('update');

      if (!parent || parent.artifactId !== (artifactId || null) || parent.messageId !== (messageId || null)) return { error: 'Parent comment not found', status: 404 } as const;
      if (parent.parentId !== null) {
        return { error: 'Cannot reply to a reply (max 1 level deep)', status: 400 } as const;
      }
      // A resolved thread is hidden and takes no replies (nor their mentions) until reopened.
      if (parent.resolvedAt) return { error: 'Reopen this thread to reply', status: 409 } as const;
    }

    const [row] = await tx
      .insert(artifactComments)
      .values({
        artifactId: artifactId || null,
        messageId: messageId || null,
        userId: user.id,
        parentId: parentId || null,
        content,
      })
      .returning();
    return { comment: row };
  });

  if ('error' in saved) {
    return NextResponse.json({ error: saved.error }, { status: saved.status });
  }
  const { comment } = saved;

  // Detached: Slack lookups must not hold the response, and neither throws.
  const appUrl = getTrustedRequestAppUrlFrom(request);
  void notifyCommentMentions({ comment, author: user, orgId, appUrl });
  void notifyThreadComment({ comment, author: user, orgId, appUrl });

  // Attach user email
  const [profile] = await db
    .select({ email: profiles.email })
    .from(profiles)
    .where(eq(profiles.id, user.id));

  // Same rule as GET: the author may resolve their thread only on a session they can view.
  let canResolve = {};
  if (!comment.parentId) {
    const sessionId = await commentSessionId(comment);
    const access = sessionId ? await getSessionAccess(sessionId, user.id, orgId) : null;
    canResolve = { can_resolve: canResolveThread(access, comment.userId, user.id) };
  }
  return NextResponse.json({
    comment: { ...mapComment(comment), user_email: profile?.email, can_edit: true, ...canResolve },
  }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const body = await request.json();
  const { commentId, content, shareId } = body;

  if (!commentId || !content) {
    return NextResponse.json({ error: 'commentId and content are required' }, { status: 400 });
  }

  if (content.length > 2000) {
    return NextResponse.json({ error: 'Content must be 2000 characters or less' }, { status: 400 });
  }

  if (!(await ownCommentStillVisible(commentId, user.id, orgId, shareId))) {
    return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
  }

  // A resolved thread takes no edits, as it takes no replies in POST: a mention
  // added while it is hidden could never notify, since the next edit diffs
  // against content that already holds it.
  const resolved = { error: 'Reopen this thread to edit', status: 409 } as const;
  const notFound = { error: 'Comment not found', status: 404 } as const;
  const saved = await db.transaction(async (tx) => {
    const [previous] = await tx
      .select({
        content: artifactComments.content,
        parentId: artifactComments.parentId,
        resolvedAt: artifactComments.resolvedAt,
      })
      .from(artifactComments)
      .where(and(eq(artifactComments.id, commentId), eq(artifactComments.userId, user.id)));
    if (!previous) return notFound;

    // Same lock as a reply in POST, so a resolve racing this edit is seen.
    if (previous.parentId) {
      const [parent] = await tx
        .select({ resolvedAt: artifactComments.resolvedAt })
        .from(artifactComments)
        .where(eq(artifactComments.id, previous.parentId))
        .for('update');
      if (parent?.resolvedAt) return resolved;
    } else if (previous.resolvedAt) {
      return resolved;
    }

    // The resolved_at guard covers a thread root resolved since the read above.
    // org-scope: the caller's own comment, on a target ownCommentStillVisible found they can view in their org.
    const [comment] = await tx
      .update(artifactComments)
      .set({ content })
      .where(
        and(
          eq(artifactComments.id, commentId),
          eq(artifactComments.userId, user.id),
          isNull(artifactComments.resolvedAt),
        ),
      )
      .returning();
    if (!comment) {
      // The comment row itself isn't locked, so the miss may also be a delete since the read.
      const [current] = await tx
        .select({ id: artifactComments.id })
        .from(artifactComments)
        .where(and(eq(artifactComments.id, commentId), eq(artifactComments.userId, user.id)));
      return current ? resolved : notFound;
    }

    return { comment, previousContent: previous.content };
  });

  if ('error' in saved) {
    return NextResponse.json({ error: saved.error }, { status: saved.status });
  }
  const { comment, previousContent } = saved;

  void notifyCommentMentions({ comment, author: user, orgId, previousContent, appUrl: getTrustedRequestAppUrlFrom(request) });

  return NextResponse.json({ comment: mapComment(comment) });
}

export async function DELETE(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { searchParams } = new URL(request.url);
  const commentId = searchParams.get('id');

  if (!commentId) {
    return NextResponse.json({ error: 'Comment ID is required' }, { status: 400 });
  }

  if (!(await ownCommentStillVisible(commentId, user.id, orgId, searchParams.get('shareId')))) {
    return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
  }

  // org-scope: the caller's own comment, on a target ownCommentStillVisible found they can view in their org.
  const deleted = await db
    .delete(artifactComments)
    .where(
      and(
        eq(artifactComments.id, commentId),
        eq(artifactComments.userId, user.id),
      ),
    )
    .returning({ id: artifactComments.id });

  if (deleted.length === 0) {
    return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}
