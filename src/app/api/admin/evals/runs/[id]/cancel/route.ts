import { NextResponse } from 'next/server';
import { z } from 'zod';
import { cancelRun } from '@/lib/agent/run-cancel';
import { recordAuditEventBestEffort } from '@/lib/audit';
import { requireAdmin } from '@/lib/auth/require-admin';
import { cancelEvalRun } from '@/lib/evals/run-store';

/**
 * Cancels one of the org's queued or running eval runs: its unstarted cases
 * never start, and the agent runs of those in flight are cancelled the way
 * Stop cancels a chat run. Another org's run is a 404; a finished one a 409.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: 'Eval run not found' }, { status: 404 });
  const result = await cancelEvalRun(admin.orgId, id);
  if (!result) return NextResponse.json({ error: 'Eval run not found' }, { status: 404 });
  if (!result.cancelled) return NextResponse.json({ error: 'This eval run has already finished.' }, { status: 409 });

  for (const runId of result.agentRunIds) await cancelRun(runId, admin.orgId);
  await recordAuditEventBestEffort({
    orgId: admin.orgId,
    actorEmail: admin.email,
    action: 'eval_run.cancel',
    target: id,
    metadata: { cancelledAgentRuns: result.agentRunIds.length },
  });
  return NextResponse.json({ cancelled: true });
}
