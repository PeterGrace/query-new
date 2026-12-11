import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { resolveDeckAccess, canManage } from '@/lib/deck/access';
import { restoreDeckVersion } from '@/lib/deck/version-manager';

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string; versionId: string }> }) {
  const { id, versionId } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  if (!canManage(await resolveDeckAccess(id, user.id, orgId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const result = await restoreDeckVersion(id, versionId, user.id, orgId);
  if (!result) return NextResponse.json({ error: 'Version not found' }, { status: 404 });
  return NextResponse.json({ active_version_id: result.activeVersionId, safety_version_id: result.safetyVersionId });
}
