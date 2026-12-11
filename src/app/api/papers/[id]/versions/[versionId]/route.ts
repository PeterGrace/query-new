import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { paperVersions } from '@/lib/db/schema';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { loadOwnOrgPaper } from '@/lib/paper/access';
import { isUuid } from '@/lib/paper/ids';

/** GET: one version's content (ProseMirror JSON), for the preview. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string; versionId: string }> }) {
  const { id, versionId } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded?.access.canEdit || !isUuid(versionId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [row] = await db.select().from(paperVersions).where(and(eq(paperVersions.id, versionId), eq(paperVersions.paperId, id), eq(paperVersions.orgId, orgId)));
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ id: row.id, version_number: row.versionNumber, content: row.content, created_at: row.createdAt.toISOString() });
}
