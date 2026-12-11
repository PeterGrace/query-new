import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { isAdmin } from '@/lib/admin';
import { db } from '@/lib/db';
import { decideDashboardAccess } from '@/lib/access/org-edit';
import { dashboards } from '@/lib/db/schema';
import { loadCertificationReview } from '@/lib/dashboards/certification';

/**
 * A certification review, for the review card. Anyone who can view the
 * dashboard (decideDashboardAccess), plus admins; the admin bypass lives here
 * because it only applies to reading a review.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; reviewId: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);

  const { id, reviewId } = await params;
  const [dashboard] = await db
    .select({ userId: dashboards.userId, viewAccess: dashboards.viewAccess, editAccess: dashboards.editAccess })
    .from(dashboards)
    .where(and(eq(dashboards.id, id), eq(dashboards.orgId, orgId)));
  if (!dashboard) {
    return NextResponse.json({ error: 'Dashboard not found' }, { status: 404 });
  }
  if (!decideDashboardAccess(dashboard, user.id).canView && !(await isAdmin(user.email, orgId))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const review = await loadCertificationReview(id, reviewId, orgId);
  if (!review) return NextResponse.json({ error: 'Review not found' }, { status: 404 });
  return NextResponse.json(review);
}
