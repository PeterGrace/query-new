import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { artifactReactions } from '@/lib/db/schema';
import { eq, and } from 'drizzle-orm';
import { canViewCommentTarget } from '@/lib/sessions/comment-target';

function mapReaction(row: typeof artifactReactions.$inferSelect) {
  return {
    id: row.id,
    artifact_id: row.artifactId,
    message_id: row.messageId,
    user_id: row.userId,
    emoji: row.emoji,
    created_at: row.createdAt,
  };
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
    ? eq(artifactReactions.artifactId, artifactId)
    : eq(artifactReactions.messageId, messageId!);

  const reactions = await db
    .select()
    .from(artifactReactions)
    .where(condition);

  return NextResponse.json({ reactions: reactions.map(mapReaction) });
}

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const body = await request.json();
  const { artifactId, messageId, emoji, shareId } = body;

  if ((!artifactId && !messageId) || !emoji) {
    return NextResponse.json({ error: '(artifactId or messageId) and emoji are required' }, { status: 400 });
  }

  if (emoji.length > 8) {
    return NextResponse.json({ error: 'Emoji must be 8 characters or less' }, { status: 400 });
  }

  if (!(await canViewCommentTarget({ artifactId, messageId, shareId }, user.id, orgId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Toggle: check if reaction already exists
  const targetCondition = artifactId
    ? eq(artifactReactions.artifactId, artifactId)
    : eq(artifactReactions.messageId, messageId);

  const [existing] = await db
    .select({ id: artifactReactions.id })
    .from(artifactReactions)
    .where(
      and(
        eq(artifactReactions.userId, user.id),
        eq(artifactReactions.emoji, emoji),
        targetCondition,
      ),
    );

  if (existing) {
    // org-scope: the caller's reaction read above through its target, which canViewCommentTarget let them view.
    await db
      .delete(artifactReactions)
      .where(eq(artifactReactions.id, existing.id));

    return NextResponse.json({ action: 'removed', emoji });
  }

  // Insert new reaction
  const [reaction] = await db
    .insert(artifactReactions)
    .values({
      artifactId: artifactId || null,
      messageId: messageId || null,
      userId: user.id,
      emoji,
    })
    .returning();

  return NextResponse.json({ action: 'added', reaction: mapReaction(reaction) }, { status: 201 });
}
