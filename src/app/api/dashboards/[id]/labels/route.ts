import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { isAdmin } from '@/lib/admin';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { dashboardLabels, dashboards } from '@/lib/db/schema';
import { and, eq } from 'drizzle-orm';
import { getDashboardLabels } from '@/lib/labels/queries';
import { checkLabelLimit, resolveLabelForAttach } from '@/lib/labels/attach';
import { decideDashboardAccess } from '@/lib/access/org-edit';

/**
 * Labels on a dashboard follow the same rule as every other dashboard edit:
 * the owner, or an admin.
 */
async function canEditDashboardLabels(dashboardId: string, user: { id: string; email: string }, orgId: string) {
  const [dashboard] = await db
    .select({ userId: dashboards.userId })
    .from(dashboards)
    .where(and(eq(dashboards.id, dashboardId), eq(dashboards.orgId, orgId)));
  if (!dashboard) return null;
  return dashboard.userId === user.id || (await isAdmin(user.email, orgId));
}

/**
 * GET /api/dashboards/[id]/labels — labels on this dashboard, for whoever may
 * view it (decideDashboardAccess), plus admins, who may change them.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  // Labels name their owners, so only someone who can view the dashboard in its
  // own org sees them; anyone else gets the same 404 as a missing dashboard.
  // user.email is the impersonated user's while impersonating (unlike
  // requireAdmin, which uses the real session): access is judged as the
  // person being acted as, matching canEditDashboardLabels above.
  const orgId = await resolveOrgId(user);
  const [dashboard] = await db
    .select({ userId: dashboards.userId, viewAccess: dashboards.viewAccess, editAccess: dashboards.editAccess })
    .from(dashboards)
    .where(and(eq(dashboards.id, id), eq(dashboards.orgId, orgId)));
  if (!dashboard || (!decideDashboardAccess(dashboard, user.id).canView && !(await isAdmin(user.email, orgId)))) {
    return NextResponse.json({ error: 'Dashboard not found' }, { status: 404 });
  }
  return NextResponse.json({ labels: await getDashboardLabels(id) });
}

/**
 * POST /api/dashboards/[id]/labels — attach a label, by `{ labelId }` or by
 * `{ name, description? }` to create-and-attach in one call.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const orgId = await resolveOrgId(user);
  const allowed = await canEditDashboardLabels(id, user, orgId);
  if (allowed === null) {
    return NextResponse.json({ error: 'Dashboard not found' }, { status: 404 });
  }
  if (!allowed) {
    return NextResponse.json(
      { error: 'Only the dashboard owner or an admin can change its labels.' },
      { status: 403 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // The org the edit check ran in, not a second lookup a switch could change.
  const resolved = await resolveLabelForAttach(body, user, orgId);
  if ('response' in resolved) return resolved.response;

  const limitError = checkLabelLimit(await getDashboardLabels(id), resolved.label.id, 'dashboard');
  if (limitError) return limitError;

  await db
    .insert(dashboardLabels)
    .values({ dashboardId: id, labelId: resolved.label.id, createdBy: user.id })
    .onConflictDoNothing();

  return NextResponse.json({ labels: await getDashboardLabels(id) }, { status: 201 });
}

/** DELETE /api/dashboards/[id]/labels?labelId=... — detach a label. */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const orgId = await resolveOrgId(user);
  const allowed = await canEditDashboardLabels(id, user, orgId);
  if (allowed === null) {
    return NextResponse.json({ error: 'Dashboard not found' }, { status: 404 });
  }
  if (!allowed) {
    return NextResponse.json(
      { error: 'Only the dashboard owner or an admin can change its labels.' },
      { status: 403 },
    );
  }

  const labelId = new URL(request.url).searchParams.get('labelId');
  if (!labelId) {
    return NextResponse.json({ error: 'labelId is required' }, { status: 400 });
  }

  await db
    .delete(dashboardLabels)
    .where(and(eq(dashboardLabels.dashboardId, id), eq(dashboardLabels.labelId, labelId)));

  return NextResponse.json({ labels: await getDashboardLabels(id) });
}
