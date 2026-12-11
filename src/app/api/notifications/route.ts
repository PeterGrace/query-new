import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { notifications } from '@/lib/db/schema';
import { and, eq, desc, isNotNull, isNull } from 'drizzle-orm';
import { notificationLink } from '@/lib/notifications/link';

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);

  const unreadOnly = request.nextUrl.searchParams.get('unreadOnly') === 'true';
  // The inbox by default; `archived=true` lists what "Clear all" moved out of it.
  const archived = request.nextUrl.searchParams.get('archived') === 'true';
  const limitParam = request.nextUrl.searchParams.get('limit');
  const offsetParam = request.nextUrl.searchParams.get('offset');
  const limit = limitParam ? Math.min(parseInt(limitParam, 10), 100) : 25;
  const offset = offsetParam ? parseInt(offsetParam, 10) : 0;

  const rows = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, user.id),
        eq(notifications.orgId, orgId),
        archived ? isNotNull(notifications.archivedAt) : isNull(notifications.archivedAt),
        unreadOnly ? eq(notifications.isRead, false) : undefined,
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(limit)
    .offset(offset);

  return NextResponse.json({ notifications: rows.map((n) => ({ ...n, link: notificationLink(n) })) });
}
