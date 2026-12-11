import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { sessionPins } from '@/lib/db/schema';
import { getSessionAccess } from '@/lib/sessions/access';

type RouteParams = { params: Promise<{ id: string }> };

/**
 * PUT /api/sessions/[id]/pin — pin the session to the top of the caller's
 * history list. Per user: the others it is shared with are unaffected.
 */
export async function PUT(_request: NextRequest, { params }: RouteParams) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id: sessionId } = await params;
  const access = await getSessionAccess(sessionId, user.id, orgId);
  if (!access?.canView) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  await db.insert(sessionPins).values({ userId: user.id, sessionId, orgId }).onConflictDoNothing();

  return NextResponse.json({ pinned: true });
}

/** DELETE /api/sessions/[id]/pin — unpin it. Only ever the caller's own row. */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id: sessionId } = await params;
  await db
    .delete(sessionPins)
    .where(and(eq(sessionPins.userId, user.id), eq(sessionPins.sessionId, sessionId), eq(sessionPins.orgId, orgId)));

  return NextResponse.json({ pinned: false });
}
