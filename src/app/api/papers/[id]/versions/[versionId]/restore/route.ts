import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { paperVersions } from '@/lib/db/schema';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { recordUserAuditEvent } from '@/lib/audit';
import { loadOwnOrgPaper } from '@/lib/paper/access';
import { isUuid } from '@/lib/paper/ids';
import { restoreVersion } from '@/lib/paper/restore';
import { PaperTooLargeError } from '@/lib/paper/sync';

/**
 * POST: make the paper's content that version's again. A new edit for
 * everyone with it open, and a new version, so restoring can itself be undone
 * from history.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string; versionId: string }> }) {
  const { id, versionId } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded?.access.canEdit || !isUuid(versionId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [row] = await db.select().from(paperVersions).where(and(eq(paperVersions.id, versionId), eq(paperVersions.paperId, id), eq(paperVersions.orgId, orgId)));
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    await restoreVersion({ paperId: id, orgId, userId: user.id, version: row });
  } catch (err) {
    if (err instanceof PaperTooLargeError) return NextResponse.json({ error: err.message }, { status: 413 });
    throw err;
  }
  await recordUserAuditEvent(user, { orgId, action: 'paper.version_restore', target: id, metadata: { versionNumber: row.versionNumber } });
  return NextResponse.json({ success: true });
}
