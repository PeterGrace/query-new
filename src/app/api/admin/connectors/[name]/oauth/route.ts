import { NextResponse } from 'next/server';
import { forgetBoltTools } from '@/lib/agent/connectors/bolt';
import { orgBoltStateStore } from '@/lib/agent/tools/bolt';
import { clearBoltConnection, revokeBoltTokens } from '@/lib/agent/tools/bolt-revoke';
import { recordAuditEventBestEffort } from '@/lib/audit';
import { requireAdmin } from '@/lib/auth/require-admin';
import { oauthConnectorOr404 } from './shared';

// DELETE: disconnects Bolt: deletes the stored connection (tokens and client
// registrations), then revokes the deleted tokens at Bolt (revokeBoltTokens:
// a failed revocation is logged, the connection stays deleted). The audit
// event's metadata is the revocation's outcome: reason codes, no tokens.
// integrations.bolt stays as it is; with no connection its runs get no Bolt
// tools.

export async function DELETE(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const notOAuth = oauthConnectorOr404((await params).name);
  if (notOAuth) return notOAuth;
  const removed = await clearBoltConnection(orgBoltStateStore(admin.orgId, admin.email));
  forgetBoltTools(admin.orgId);
  const revocation = await revokeBoltTokens(removed);
  await recordAuditEventBestEffort({ orgId: admin.orgId, actorEmail: admin.email, action: 'connector.oauth_disconnect', target: 'bolt', metadata: revocation });
  return NextResponse.json({ ok: true });
}
