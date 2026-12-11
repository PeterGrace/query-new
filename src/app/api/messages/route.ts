import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { messages, artifacts, sessionMemories, runs } from '@/lib/db/schema';
import { and, eq } from 'drizzle-orm';
import { getSessionAccess } from '@/lib/sessions/access';
import { canEditRole } from '@/lib/access/org-edit';

export async function DELETE(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const messageId = searchParams.get('id');

  if (!messageId) {
    return NextResponse.json({ error: 'Message id is required' }, { status: 400 });
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  // Fetch the message to get its session
  const [message] = await db
    .select({ id: messages.id, sessionId: messages.sessionId })
    .from(messages)
    .where(eq(messages.id, messageId))
    .limit(1);

  if (!message) {
    return NextResponse.json({ error: 'Message not found' }, { status: 404 });
  }

  // Check write access: owner, editor member, or org-wide editor
  const access = await getSessionAccess(message.sessionId, user.id, orgId);

  // Same answer as a missing message: the session may be in another org.
  if (!access) {
    return NextResponse.json({ error: 'Message not found' }, { status: 404 });
  }

  if (!canEditRole(access.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Clear FK references that don't cascade — these records stay but lose
  // their link to this message so the delete isn't blocked.
  await Promise.all([
    db.update(artifacts).set({ messageId: null }).where(eq(artifacts.messageId, messageId)),
    db.update(sessionMemories).set({ messageId: null }).where(eq(sessionMemories.messageId, messageId)),
    db.update(runs).set({ messageId: null }).where(and(eq(runs.messageId, messageId), eq(runs.orgId, orgId))),
  ]);

  // Delete the message (cascades to reactions and comments automatically)
  await db.delete(messages).where(and(eq(messages.id, messageId), eq(messages.sessionId, message.sessionId)));

  return NextResponse.json({ success: true });
}
