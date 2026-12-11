import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { sessionLabels } from '@/lib/db/schema';
import { and, eq } from 'drizzle-orm';
import { canEditSessionLabels, getSessionLabels } from '@/lib/labels/queries';
import { checkLabelLimit, resolveLabelForAttach } from '@/lib/labels/attach';
import { getSessionAccess } from '@/lib/sessions/access';

/** GET /api/sessions/[id]/labels — labels on this conversation. */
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
  if (!(await getSessionAccess(id, user.id, orgId))?.canView) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return NextResponse.json({ labels: await getSessionLabels(id) });
}

/**
 * POST /api/sessions/[id]/labels — attach a label.
 *
 * Accepts `{ labelId }` for an existing label, or `{ name, description? }` to
 * create-and-attach in one call so the picker's "Create «x»" row is a single
 * round trip.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id } = await params;
  if (!(await canEditSessionLabels(id, user.id, orgId))) {
    return NextResponse.json(
      { error: 'You need edit access to this conversation to change its labels.' },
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

  const limitError = checkLabelLimit(await getSessionLabels(id), resolved.label.id, 'conversation');
  if (limitError) return limitError;

  await db
    .insert(sessionLabels)
    .values({ sessionId: id, labelId: resolved.label.id, createdBy: user.id })
    .onConflictDoNothing();

  return NextResponse.json({ labels: await getSessionLabels(id) }, { status: 201 });
}

/** DELETE /api/sessions/[id]/labels?labelId=... — detach a label. */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id } = await params;
  if (!(await canEditSessionLabels(id, user.id, orgId))) {
    return NextResponse.json(
      { error: 'You need edit access to this conversation to change its labels.' },
      { status: 403 },
    );
  }

  const labelId = new URL(request.url).searchParams.get('labelId');
  if (!labelId) {
    return NextResponse.json({ error: 'labelId is required' }, { status: 400 });
  }

  await db
    .delete(sessionLabels)
    .where(and(eq(sessionLabels.sessionId, id), eq(sessionLabels.labelId, labelId)));

  return NextResponse.json({ labels: await getSessionLabels(id) });
}
