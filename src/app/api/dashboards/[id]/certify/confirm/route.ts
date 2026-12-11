import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { isActingAsSomeoneElse } from '@/lib/auth/acting-as';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { dashboardCertificationReviews, dashboards } from '@/lib/db/schema';
import {
  certificationStanding,
  certifyDashboard,
  computeCertificationContentHash,
  latestCertificationReviewId,
} from '@/lib/dashboards/certification';
import { certifyBlocker } from '@/lib/dashboards/certification-audit';

/**
 * The owner's answer to "certify this dashboard?" after a passing review.
 * Certifying also publishes: a certified dashboard is, by definition, one the
 * whole company can find. The certification is pinned to the dashboard version
 * holding the reviewed state. Refused unless the review passed, is the newest
 * one, the dashboard hasn't changed since it ran, and isn't already certified
 * (a certification due for re-certification can be renewed, by a review run
 * once it is due).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (isActingAsSomeoneElse(user)) {
    return NextResponse.json({ error: 'Dashboards cannot be certified while acting as another user' }, { status: 403 });
  }
  const orgId = await resolveOrgId(user);

  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { reviewId?: unknown };
  if (typeof body.reviewId !== 'string') {
    return NextResponse.json({ error: 'reviewId is required' }, { status: 400 });
  }

  const [dashboard] = await db
    .select({
      userId: dashboards.userId,
      certifiedBy: dashboards.certifiedBy,
      certifiedAt: dashboards.certifiedAt,
      certifiedContentHash: dashboards.certifiedContentHash,
    })
    .from(dashboards)
    .where(and(eq(dashboards.id, id), eq(dashboards.orgId, orgId)));
  if (!dashboard || dashboard.userId !== user.id) {
    return NextResponse.json({ error: 'Not found or forbidden' }, { status: 404 });
  }

  const [review] = await db
    .select({
      id: dashboardCertificationReviews.id,
      status: dashboardCertificationReviews.status,
      contentHash: dashboardCertificationReviews.contentHash,
      createdAt: dashboardCertificationReviews.createdAt,
    })
    .from(dashboardCertificationReviews)
    .where(and(eq(dashboardCertificationReviews.id, body.reviewId), eq(dashboardCertificationReviews.dashboardId, id)));
  if (!review) return NextResponse.json({ error: 'Review not found' }, { status: 404 });

  const [currentHash, latestId] = await Promise.all([
    computeCertificationContentHash(id, orgId),
    latestCertificationReviewId(id),
  ]);
  const blocker = certifyBlocker({
    status: review.status,
    isCurrent: currentHash === review.contentHash,
    isLatest: latestId === review.id,
    // A certification from before reviews (no stored hash) vouches for nothing
    // current, and one that has come due may be renewed by a review run once due.
    ...(await certificationStanding(dashboard, currentHash, review, orgId)),
  });
  if (blocker) return NextResponse.json({ error: blocker }, { status: 409 });

  const { certifiedAt } = await certifyDashboard(id, { id: review.id, contentHash: review.contentHash }, user.id, orgId);

  return NextResponse.json({ certified: true, is_public: true, certified_at: certifiedAt.toISOString() });
}
