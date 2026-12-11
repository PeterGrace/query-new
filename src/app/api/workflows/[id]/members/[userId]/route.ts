import { NextRequest, NextResponse } from 'next/server';
import { recordUserAuditEvent } from '@/lib/audit';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { db } from '@/lib/db';
import { workflowMembers } from '@/lib/db/schema';
import { getWorkflowRole } from '@/lib/agent/tools/workflow-app';
import { resolveOrgId } from '@/lib/orgs/context';
import { and, eq } from 'drizzle-orm';

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; userId: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: workflowId, userId: targetUserId } = await params;
  const orgId = await resolveOrgId(user);

  // Only owners can remove members, of a workflow in the caller's org, by the
  // same rule as PATCH /api/workflows/[id] (getWorkflowRole): the email-domain check included.
  if ((await getWorkflowRole(workflowId, user.id, orgId)) !== 'owner') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // The owner row isn't a "share"; removing it would orphan the app.
  if (targetUserId === user.id) {
    return NextResponse.json({ error: "The owner can't be removed" }, { status: 400 });
  }

  const removed = await db
    .delete(workflowMembers)
    .where(
      and(
        eq(workflowMembers.workflowId, workflowId),
        eq(workflowMembers.userId, targetUserId),
      ),
    )
    .returning({ id: workflowMembers.id });

  if (removed.length > 0) {
    await recordUserAuditEvent(user, { orgId, action: 'workflow.member_remove', target: workflowId, metadata: { memberId: targetUserId } });
  }
  return NextResponse.json({ ok: true });
}
