import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, lt } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { decideDashboardAccess } from '@/lib/access/org-edit';
import { dashboards, dashboardVersions } from '@/lib/db/schema';
import { buildDashboardSnapshot } from '@/lib/dashboard/version-manager';
import { diffDashboardSnapshots } from '@/lib/dashboard/version-diff';
import type { DashboardSnapshot } from '@/types';

// Version history: what one version changed, against the version before it
// (?against=previous, the default), or what restoring it would change in the
// live dashboard (?against=current). Same access as the version list: editors.

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; versionId: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id, versionId } = await params;
  const against = request.nextUrl.searchParams.get('against') ?? 'previous';
  if (against !== 'previous' && against !== 'current') {
    return NextResponse.json({ error: 'Expected ?against=previous or ?against=current' }, { status: 400 });
  }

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

  const [version] = await db
    .select({ versionNumber: dashboardVersions.versionNumber, snapshot: dashboardVersions.snapshot })
    .from(dashboardVersions)
    .where(and(eq(dashboardVersions.id, versionId), eq(dashboardVersions.dashboardId, id)));
  if (!version) {
    return NextResponse.json({ error: 'Version not found' }, { status: 404 });
  }
  const snapshot = version.snapshot as DashboardSnapshot;

  if (against === 'current') {
    const live = await buildDashboardSnapshot(id, orgId);
    if (!live) return NextResponse.json({ error: 'Dashboard not found' }, { status: 404 });
    // From the live dashboard to this version: what a restore would change.
    return NextResponse.json({ against: null, diff: diffDashboardSnapshots(live, snapshot) });
  }

  // Pruning leaves gaps in the numbering, so "previous" is the newest older one
  // that still exists; with none, everything in this version is new.
  const [previous] = await db
    .select({ id: dashboardVersions.id, versionNumber: dashboardVersions.versionNumber, snapshot: dashboardVersions.snapshot })
    .from(dashboardVersions)
    .where(and(eq(dashboardVersions.dashboardId, id), lt(dashboardVersions.versionNumber, version.versionNumber)))
    .orderBy(desc(dashboardVersions.versionNumber))
    .limit(1);

  return NextResponse.json({
    against: previous ? { id: previous.id, version_number: previous.versionNumber } : null,
    diff: diffDashboardSnapshots((previous?.snapshot as DashboardSnapshot | undefined) ?? null, snapshot),
  });
}
