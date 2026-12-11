import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { getSessionAccess } from '@/lib/sessions/access';
import { editPlan, getPlan, PlanConflictError, PlanNotFoundError } from '@/lib/plans/store';
import { PlanInputError } from '@/lib/plans/ops';
import { steerPlanRevision, planRevisionText } from '@/lib/plans/steer';
import { notifyPlanChanged } from '@/lib/plans/notify';
import { planEditSchema } from '@/lib/plans/types';

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/sessions/[id]/plan — the session's working plan, or `{ plan: null }`. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id: sessionId } = await params;
  const access = await getSessionAccess(sessionId, user.id, orgId);
  if (!access?.canView) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const canEdit = access.role === 'owner' || access.role === 'editor';
  return NextResponse.json({ plan: await getPlan(sessionId, orgId), canEdit });
}

/**
 * PATCH /api/sessions/[id]/plan — an editor's change to the plan:
 * `{ version, purpose?, steps? }`, `steps` being the full list in order (a
 * step without an id is new). 409 with the current plan when `version` is
 * stale. A run in progress started by this user is told through a steer.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id: sessionId } = await params;
  const access = await getSessionAccess(sessionId, user.id, orgId);
  if (!access?.canView) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (access.role !== 'owner' && access.role !== 'editor') {
    return NextResponse.json({ error: 'You need edit access to this conversation to change its plan.' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const parsed = planEditSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join('; ') }, { status: 400 });
  }

  try {
    const { before, after } = await editPlan(sessionId, orgId, parsed.data, user.id);
    await notifyPlanChanged(sessionId);
    let steered = false;
    try {
      steered = (await steerPlanRevision(sessionId, orgId, user.id, user.realUserId ?? null, planRevisionText(before, after))) !== null;
    } catch (err) {
      // The edit is saved; the next run reads it from the plan section.
      console.error(`[plan] Failed to steer the plan edit into session ${sessionId}:`, err);
    }
    return NextResponse.json({ plan: after, steered });
  } catch (err) {
    if (err instanceof PlanConflictError) {
      return NextResponse.json({ error: err.message, plan: err.current }, { status: 409 });
    }
    if (err instanceof PlanNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err instanceof PlanInputError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }
}
