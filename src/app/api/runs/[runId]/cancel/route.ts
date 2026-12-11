import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db, getPool } from '@/lib/db';
import { runs, sessions } from '@/lib/db/schema';
import { eq, and, inArray } from 'drizzle-orm';
import { cancelRun } from '@/lib/agent/run-cancel';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { runId } = await params;

  // Fetch run to check ownership and session
  const [run] = await db
    .select({ id: runs.id, userId: runs.userId, sessionId: runs.sessionId, status: runs.status })
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.orgId, orgId), inArray(runs.status, ['pending', 'running', 'queued'])));

  if (!run) {
    return NextResponse.json({ error: 'Run not found or already finished' }, { status: 404 });
  }

  // Check if current user can cancel: run owner OR session owner
  let canCancel = run.userId === user.id;
  if (!canCancel && run.sessionId) {
    const [session] = await db
      .select({ userId: sessions.userId })
      .from(sessions)
      .where(and(eq(sessions.id, run.sessionId), eq(sessions.orgId, orgId)));
    if (session?.userId === user.id) canCancel = true;
  }

  if (!canCancel) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  if (!(await cancelRun(runId, orgId))) {
    return NextResponse.json({ error: 'Run not found or already finished' }, { status: 404 });
  }

  // Notify session participants that queue changed
  if (run.sessionId) {
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query(`SELECT pg_notify('session_events', $1)`, [`${run.sessionId}:__queue__:0`]);
    } finally {
      client.release();
    }
  }

  return NextResponse.json({ ok: true });
}
