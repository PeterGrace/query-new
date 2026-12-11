import { NextResponse } from 'next/server';
import { recordAuditEventBestEffort } from '@/lib/audit';
import { requireAdmin } from '@/lib/auth/require-admin';
import { orgBoltStateStore, startBoltAuthorization } from '@/lib/agent/tools/bolt';
import { oauthConnectorOr404, oauthRedirectUri } from '../shared';

// POST: starts the admin's Bolt authorization (discovery, dynamic client
// registration, PKCE S256) and returns Bolt's consent URL for the page to
// navigate to. A POST, so the same-origin check (src/proxy.ts) applies: no
// other site can start one. The callback finishes it.

export async function POST(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const notOAuth = oauthConnectorOr404((await params).name);
  if (notOAuth) return notOAuth;
  try {
    const url = await startBoltAuthorization(orgBoltStateStore(admin.orgId, admin.email), oauthRedirectUri(request), admin.email);
    await recordAuditEventBestEffort({ orgId: admin.orgId, actorEmail: admin.email, action: 'connector.oauth_start', target: 'bolt', metadata: null });
    return NextResponse.json({ url: url.toString() });
  } catch (err) {
    console.error('[bolt-oauth] start failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: `Could not start the Bolt connection: ${err instanceof Error ? err.message : 'unknown error'}` }, { status: 502 });
  }
}
