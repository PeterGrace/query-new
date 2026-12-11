import { NextResponse } from 'next/server';
import { recordUserAuditEvent } from '@/lib/audit';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { revokeToken } from '@/lib/mcp-server/tokens';

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;

  // Revocation is never gated by the rollout flag — a user must always be able
  // to kill a credential they hold.
  const orgId = await resolveOrgId(user);
  const revoked = await revokeToken(user.id, orgId, id);
  if (!revoked) {
    return NextResponse.json({ error: 'Token not found' }, { status: 404 });
  }
  await recordUserAuditEvent(user, { orgId, action: 'api_token.revoke', target: id });

  return NextResponse.json({ success: true });
}
