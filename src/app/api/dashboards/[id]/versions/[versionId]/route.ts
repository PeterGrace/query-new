import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { decideDashboardAccess } from '@/lib/access/org-edit';
import { dashboards, dashboardVersions } from '@/lib/db/schema';
import { and, eq } from 'drizzle-orm';
import {
  DashboardSnapshot,
  DashboardVersion,
  DashboardVersionAuthorKind,
} from '@/types';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; versionId: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id, versionId } = await params;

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

  const [row] = await db
    .select()
    .from(dashboardVersions)
    .where(and(
      eq(dashboardVersions.id, versionId),
      eq(dashboardVersions.dashboardId, id),
    ));

  if (!row) {
    return NextResponse.json({ error: 'Version not found' }, { status: 404 });
  }

  const payload: DashboardVersion = {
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
    run_id: row.runId,
    trigger_message_id: row.triggerMessageId,
    snapshot: row.snapshot as DashboardSnapshot,
  };

  return NextResponse.json(payload);
}
