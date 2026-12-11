import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { decideDashboardAccess } from '@/lib/access/org-edit';
import { dashboards, dashboardVersions, profiles } from '@/lib/db/schema';
import { and, desc, eq } from 'drizzle-orm';
import { DashboardVersionAuthorKind } from '@/types';
import type { DashboardVersionListItem } from '@/lib/dashboard/version-author';

function mapListItem(
  row: typeof dashboardVersions.$inferSelect,
  authorEmail: string | null,
  viewerId: string,
): DashboardVersionListItem {
  return {
    id: row.id,
    dashboard_id: row.dashboardId,
    version_number: row.versionNumber,
    created_at: row.createdAt?.toISOString() ?? '',
    author_kind: row.authorKind as DashboardVersionAuthorKind,
    author_user_id: row.authorUserId,
    change_summary: row.changeSummary,
    thumbnail: row.thumbnail,
    restored_from_version_id: row.restoredFromVersionId,
    certified: row.certifiedReviewId != null,
    author_email: authorEmail,
    author_is_viewer: row.authorUserId != null && row.authorUserId === viewerId,
  };
}

export async function GET(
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
    .select({ userId: dashboards.userId, viewAccess: dashboards.viewAccess, editAccess: dashboards.editAccess })
    .from(dashboards)
    .where(and(eq(dashboards.id, id), eq(dashboards.orgId, orgId)));

  if (!dashboard) {
    return NextResponse.json({ error: 'Dashboard not found' }, { status: 404 });
  }
  if (!decideDashboardAccess(dashboard, user.id).canEdit) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Snapshot intentionally excluded from list endpoint — keeps the poll cheap.
  const rows = await db
    .select({ version: dashboardVersions, authorEmail: profiles.email })
    .from(dashboardVersions)
    .leftJoin(profiles, eq(profiles.id, dashboardVersions.authorUserId))
    .where(eq(dashboardVersions.dashboardId, id))
    .orderBy(desc(dashboardVersions.versionNumber));

  return NextResponse.json(rows.map((r) => mapListItem(r.version, r.authorEmail, user.id)));
}
