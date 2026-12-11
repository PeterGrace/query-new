import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { decideDashboardAccess } from '@/lib/access/org-edit';
import { dashboards, dashboardBookmarks } from '@/lib/db/schema';
import { and, eq, sql } from 'drizzle-orm';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id } = await params;

  const [dashboard] = await db
    .select({ id: dashboards.id, viewAccess: dashboards.viewAccess, userId: dashboards.userId, editAccess: dashboards.editAccess })
    .from(dashboards)
    .where(and(eq(dashboards.id, id), eq(dashboards.orgId, orgId)));

  if (!dashboard) {
    return NextResponse.json({ error: 'Dashboard not found' }, { status: 404 });
  }

  if (!decideDashboardAccess(dashboard, user.id).canView) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  await db
    .insert(dashboardBookmarks)
    .values({ userId: user.id, dashboardId: id })
    .onConflictDoNothing();

  const [{ count }] = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(dashboardBookmarks)
    .where(eq(dashboardBookmarks.dashboardId, id));

  return NextResponse.json({ bookmarked: true, bookmark_count: count });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const orgId = await resolveOrgId(user);
  const { id } = await params;

  // Only ever the caller's own row.
  await db
    .delete(dashboardBookmarks)
    .where(and(eq(dashboardBookmarks.userId, user.id), eq(dashboardBookmarks.dashboardId, id)));

  // Counted through the org's dashboard: another org's reads 0, like a missing one.
  const [{ count }] = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(dashboardBookmarks)
    .innerJoin(dashboards, eq(dashboards.id, dashboardBookmarks.dashboardId))
    .where(and(eq(dashboardBookmarks.dashboardId, id), eq(dashboards.orgId, orgId)));

  return NextResponse.json({ bookmarked: false, bookmark_count: count });
}
