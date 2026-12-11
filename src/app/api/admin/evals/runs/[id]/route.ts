import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { evalCaseBaselines, getEvalRun } from '@/lib/evals/run-store';
import { getSessionsDefaultVisibility } from '@/lib/sessions/access';

/**
 * One of the org's eval runs with its case results, in run order. Another org's run is a 404.
 * Also, for the results page: each case's result to compare with (its latest
 * earlier pass or fail, evalCaseBaselines), and whether the viewer may open the cases'
 * sessions: they are the starter's, private unless the org shows every chat.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: 'Eval run not found' }, { status: 404 });
  const found = await getEvalRun(admin.orgId, id);
  if (!found) return NextResponse.json({ error: 'Eval run not found' }, { status: 404 });
  const [baselines, sessionsViewable] = await Promise.all([
    evalCaseBaselines(admin.orgId, id),
    found.run.startedBy === admin.profileId
      ? true
      : // An invalid org section throws; closed, rather than failing every poll of the page.
        getSessionsDefaultVisibility(admin.orgId).then(
          (v) => v === 'org',
          () => false,
        ),
  ]);
  return NextResponse.json({ ...found, baselines, sessionsViewable });
}
