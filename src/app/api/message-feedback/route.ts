import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { messageFeedback, messages } from '@/lib/db/schema';
import { getSessionAccess } from '@/lib/sessions/access';
import { eq, and } from 'drizzle-orm';

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { searchParams } = new URL(request.url);
  const sessionId = searchParams.get('sessionId');
  if (!sessionId) {
    return NextResponse.json({ error: 'sessionId is required' }, { status: 400 });
  }

  const rows = await db
    .select({
      messageId: messageFeedback.messageId,
      rating: messageFeedback.rating,
      comment: messageFeedback.comment,
    })
    .from(messageFeedback)
    .where(
      and(
        eq(messageFeedback.sessionId, sessionId),
        eq(messageFeedback.orgId, orgId),
        eq(messageFeedback.userId, user.id),
      ),
    );

  return NextResponse.json({ feedback: rows });
}

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  let body: { messageId?: string; sessionId?: string; rating?: string; comment?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const { messageId, sessionId, rating, comment } = body;

  if (!messageId || !sessionId || !rating) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  if (!['positive', 'negative'].includes(rating)) {
    return NextResponse.json({ error: 'Invalid rating' }, { status: 400 });
  }

  // Rate only a message of a session you can see (and in your org).
  const access = await getSessionAccess(sessionId, user.id, orgId);
  const [message] = access?.canView
    ? await db
        .select({ id: messages.id })
        .from(messages)
        .where(and(eq(messages.id, messageId), eq(messages.sessionId, sessionId)))
        .limit(1)
    : [];
  if (!message) {
    return NextResponse.json({ error: 'Message not found' }, { status: 404 });
  }

  const [existing] = await db
    .select({ id: messageFeedback.id })
    .from(messageFeedback)
    .where(
      and(
        eq(messageFeedback.messageId, messageId),
        eq(messageFeedback.userId, user.id),
        eq(messageFeedback.orgId, orgId),
      ),
    );

  if (existing) {
    await db
      .update(messageFeedback)
      .set({ rating, comment: comment || null, updatedAt: new Date() })
      .where(and(eq(messageFeedback.id, existing.id), eq(messageFeedback.orgId, orgId)));
  } else {
    await db.insert(messageFeedback).values({
      userId: user.id,
      sessionId,
      messageId,
      rating,
      comment: comment || null,
      orgId,
    });
  }

  return NextResponse.json({ ok: true, rating });
}

export async function DELETE(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { searchParams } = new URL(request.url);
  const messageId = searchParams.get('messageId');
  if (!messageId) {
    return NextResponse.json({ error: 'messageId is required' }, { status: 400 });
  }

  await db
    .delete(messageFeedback)
    .where(
      and(
        eq(messageFeedback.messageId, messageId),
        eq(messageFeedback.userId, user.id),
        eq(messageFeedback.orgId, orgId),
      ),
    );

  return NextResponse.json({ ok: true });
}
