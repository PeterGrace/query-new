import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { runs, messages, profiles } from '@/lib/db/schema';
import { eq, and, inArray } from 'drizzle-orm';
import { getSessionAccess } from '@/lib/sessions/access';

export interface QueueItem {
  runId: string;
  status: 'running' | 'queued';
  position: number;
  userId: string;
  userEmail: string;
  userInitials: string;
  messagePreview: string;
  canCancel: boolean;
}

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/sessions/[id]/queue — returns running + queued runs for a session */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id: sessionId } = await params;

  // Verify session access
  const access = await getSessionAccess(sessionId, user.id, orgId);
  if (!access?.canView) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Fetch running + queued runs ordered by created_at
  const activeRuns = await db
    .select({
      id: runs.id,
      status: runs.status,
      userId: runs.userId,
      messageId: runs.messageId,
      createdAt: runs.createdAt,
    })
    .from(runs)
    .where(and(eq(runs.sessionId, sessionId), eq(runs.orgId, orgId), inArray(runs.status, ['running', 'queued'])))
    .orderBy(runs.createdAt);

  if (activeRuns.length === 0) {
    return NextResponse.json({ items: [] });
  }

  // Fetch user profiles for all run owners
  const userIds = [...new Set(activeRuns.map((r) => r.userId).filter(Boolean))] as string[];
  const profileRows = await db
    .select({ id: profiles.id, email: profiles.email })
    .from(profiles)
    .where(inArray(profiles.id, userIds));
  const profileMap = new Map(profileRows.map((p) => [p.id, p.email ?? '']));

  // Fetch message contents
  const messageIds = activeRuns.map((r) => r.messageId).filter(Boolean) as string[];
  let messageMap = new Map<string, string>();
  if (messageIds.length > 0) {
    const msgRows = await db
      .select({ id: messages.id, content: messages.content })
      .from(messages)
      .where(inArray(messages.id, messageIds));
    messageMap = new Map(msgRows.map((m) => [m.id, m.content]));
  }

  const items: QueueItem[] = activeRuns.map((run, idx) => {
    const email = profileMap.get(run.userId) ?? '';
    const content = run.messageId ? (messageMap.get(run.messageId) ?? '') : '';
    const canCancel = run.userId === user.id || access.role === 'owner';

    return {
      runId: run.id,
      status: run.status as 'running' | 'queued',
      position: idx + 1,
      userId: run.userId,
      userEmail: email,
      userInitials: email.slice(0, 2).toUpperCase(),
      messagePreview: content.slice(0, 80),
      canCancel,
    };
  });

  return NextResponse.json({ items });
}
