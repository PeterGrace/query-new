import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { isAdmin } from '@/lib/admin';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { dashboards, dashboardWidgets } from '@/lib/db/schema';
import { getRunningReviewForDashboard, uncertifyDashboard } from '@/lib/dashboards/certification';
import { certificationLoopActive, startCertificationReview } from '@/lib/dashboards/certification-loop';
import { isRunRefusal } from '@/lib/agent/run-admission';

/**
 * Start a certification review: an agent run in the dashboard's own session,
 * so it streams into the chat sidebar like any other turn. Owner only — the
 * creator certifies their own dashboard once the review passes (see
 * ./confirm/route.ts). Returns the same shape as POST /api/chat.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const orgId = await resolveOrgId(user);
  const [dashboard] = await db
    .select({ userId: dashboards.userId, sessionId: dashboards.sessionId })
    .from(dashboards)
    .where(and(eq(dashboards.id, id), eq(dashboards.orgId, orgId)));
  if (!dashboard || dashboard.userId !== user.id) {
    return NextResponse.json({ error: 'Not found or forbidden' }, { status: 404 });
  }

  const [widget] = await db
    .select({ id: dashboardWidgets.id })
    .from(dashboardWidgets)
    .where(eq(dashboardWidgets.dashboardId, id))
    .limit(1);
  if (!widget) {
    return NextResponse.json({ error: 'Add at least one widget before requesting certification.' }, { status: 400 });
  }

  if (await getRunningReviewForDashboard(id) || await certificationLoopActive(id, orgId)) {
    return NextResponse.json({ error: 'A certification review is already running for this dashboard.' }, { status: 409 });
  }

  // Round 0 of a new loop: if the review asks for changes, the dashboard agent
  // applies them and the dashboard is re-reviewed (src/lib/dashboards/certification-loop.ts).
  const sessionId = dashboard.sessionId;
  const started = await startCertificationReview({
    sessionId,
    orgId,
    dashboardId: id,
    userId: user.id,
    actingUserId: user.realUserId,
    senderEmail: user.email,
  });
  if (isRunRefusal(started)) return NextResponse.json({ error: started.message }, { status: 429 });
  const { runId, reviewId, queued } = started;

  return NextResponse.json(
    { runId, sessionId, queued, reviewId, senderEmail: user.email },
    { status: 202 },
  );
}

/** Remove a certification. The owner or an admin. Leaves the dashboard public. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const orgId = await resolveOrgId(user);
  const [dashboard] = await db
    .select({ userId: dashboards.userId })
    .from(dashboards)
    .where(and(eq(dashboards.id, id), eq(dashboards.orgId, orgId)));
  if (!dashboard || (dashboard.userId !== user.id && !(await isAdmin(user.email, orgId)))) {
    return NextResponse.json({ error: 'Not found or forbidden' }, { status: 404 });
  }

  await uncertifyDashboard(id, orgId);

  return NextResponse.json({ certified: false });
}
