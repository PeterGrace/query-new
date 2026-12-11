import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { runs } from '@/lib/db/schema';
import { eq, and } from 'drizzle-orm';

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const sessionId = request.nextUrl.searchParams.get('sessionId');
  const status = request.nextUrl.searchParams.get('status');

  if (!sessionId) {
    return NextResponse.json({ error: 'sessionId is required' }, { status: 400 });
  }

  const conditions = [
    eq(runs.userId, user.id),
    eq(runs.sessionId, sessionId),
  ];

  if (status) {
    conditions.push(eq(runs.status, status));
  }

  const results = await db
    .select()
    .from(runs)
    .where(and(eq(runs.orgId, orgId), ...conditions));

  // Who impersonated the runs' user is for the audit log, not for them.
  return NextResponse.json(results.map(({ actingUserId: _actingUserId, ...shown }) => shown));
}
