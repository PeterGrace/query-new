import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { sessions, workflows } from '@/lib/db/schema';
import { getWorkflowRole } from '@/lib/agent/tools/workflow-app';
import { eq, and, desc, sql } from 'drizzle-orm';

// GET — list this user's sessions for the workflow
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);

  const { id: workflowId } = await params;

  // Verify workflow is accessible
  const [workflow] = await db
    .select({ id: workflows.id })
    .from(workflows)
    .where(and(eq(workflows.id, workflowId), eq(workflows.orgId, orgId)));

  if (!workflow) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Anyone getWorkflowRole lets open the app may use it; sessions are
  // per-user, so that's the only check.
  if (!(await getWorkflowRole(workflowId, user.id, orgId))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const rows = await db
    .select({
      id: sessions.id,
      title: sessions.title,
      createdAt: sessions.createdAt,
      updatedAt: sessions.updatedAt,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.workflowId, workflowId),
        eq(sessions.userId, user.id),
        eq(sessions.orgId, orgId),
        // Only chats with something in them; opening the app makes an empty
        // session, and a list of "Untitled chat"s is noise.
        sql`EXISTS (SELECT 1 FROM app.messages m WHERE m.session_id = ${sessions.id})`,
      ),
    )
    .orderBy(desc(sessions.updatedAt))
    .limit(20);

  return NextResponse.json({ sessions: rows });
}

// POST — create a new session for this workflow (no message sent)
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);

  const { id: workflowId } = await params;

  // Verify workflow exists and is accessible
  const [workflow] = await db
    .select({ name: workflows.name })
    .from(workflows)
    .where(and(eq(workflows.id, workflowId), eq(workflows.orgId, orgId)));

  if (!workflow) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Anyone getWorkflowRole lets open the app may use it; sessions are
  // per-user, so that's the only check.
  if (!(await getWorkflowRole(workflowId, user.id, orgId))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Reuse this user's empty session for the workflow if there is one —
  // opening the app or "+ New Chat" repeatedly shouldn't pile up blank chats.
  const [empty] = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(
      and(
        eq(sessions.workflowId, workflowId),
        eq(sessions.userId, user.id),
        eq(sessions.orgId, orgId),
        sql`NOT EXISTS (SELECT 1 FROM app.messages m WHERE m.session_id = ${sessions.id})`,
      ),
    )
    .limit(1);
  if (empty) return NextResponse.json({ sessionId: empty.id }, { status: 200 });

  const [session] = await db
    .insert(sessions)
    .values({
      userId: user.id,
      title: null, // will be set after first message
      workflowId,
      orgId,
    })
    .returning({ id: sessions.id });

  return NextResponse.json({ sessionId: session.id }, { status: 201 });
}
