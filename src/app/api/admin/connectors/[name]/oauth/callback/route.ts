import { NextResponse } from 'next/server';
import { forgetBoltTools, webChatBoltToolCount } from '@/lib/agent/connectors/bolt';
import type { IntegrationsSection } from '@/lib/agent/connectors/types';
import { completeBoltAuthorization, listBoltTools, orgBoltStateStore } from '@/lib/agent/tools/bolt';
import { recordAuditEventBestEffort } from '@/lib/audit';
import { requireAdmin } from '@/lib/auth/require-admin';
import { setIntegrationInOrgYaml, storedIntegrations } from '@/lib/org-config/connector-form';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { ORG_CONFIG_SCHEMA_VERSION } from '@/lib/org-config/schema';
import { getLatestOrgConfigVersion, saveOrgConfigIfLatest } from '@/lib/org-config/store';
import { backToConnectors, oauthConnectorOr404 } from '../shared';

// GET: where Bolt sends the admin back. Checks the state the same admin
// started with, exchanges the code (PKCE), turns integrations.bolt on in a new
// org config version when it isn't on yet, and calls tools/list to prove the
// connection. Then back to the Connectors page, with the outcome as a code in
// the query (the page has the text: anyone can link there with any query).

export async function GET(request: Request, { params }: { params: Promise<{ name: string }> }): Promise<Response> {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const notOAuth = oauthConnectorOr404((await params).name);
  if (notOAuth) return notOAuth;
  const back = backToConnectors;

  const search = new URL(request.url).searchParams;
  const code = search.get('code');
  const state = search.get('state');
  const refused = search.get('error');
  // Only the OAuth error code, never error_description: anyone can craft this link, so its free text is not Bolt's.
  if (refused) return back({ bolt: refused === 'access_denied' ? 'denied' : 'refused' });
  if (!code || !state) return back({ bolt: 'no_code' });

  const store = orgBoltStateStore(admin.orgId, admin.email);
  try {
    await completeBoltAuthorization(store, admin.email, { code, state, iss: search.get('iss') });
  } catch (err) {
    console.error('[bolt-oauth] callback failed:', err instanceof Error ? err.message : err);
    const message = err instanceof Error ? err.message : '';
    return back({ bolt: /not started here/.test(message) ? 'not_started' : /too long/.test(message) ? 'expired' : 'failed' });
  }
  forgetBoltTools(admin.orgId);

  const enabled = await enableBolt(admin.orgId, admin.email);
  let listed: Awaited<ReturnType<typeof listBoltTools>> | null = null;
  try {
    listed = await listBoltTools(store, { timeoutMs: 15_000 });
  } catch (err) {
    console.error('[bolt-oauth] tools/list after connecting failed:', err instanceof Error ? err.message : err);
  }
  // What a web chat run gets, after the read-only gate: not everything Bolt lists.
  const toolCount = listed && typeof enabled !== 'string' ? webChatBoltToolCount(listed, enabled.settings) : null;
  await recordAuditEventBestEffort({ orgId: admin.orgId, actorEmail: admin.email, action: 'connector.oauth_connect', target: 'bolt', metadata: { tools: listed?.length ?? null, webChatTools: toolCount } });

  if (typeof enabled === 'string') {
    console.error(`[bolt-oauth] connected, but not enabled: ${enabled}`);
    return back({ bolt: 'not_enabled' });
  }
  if (toolCount === null) return back({ bolt: 'no_tools' });
  return back({ bolt: 'connected', tools: String(toolCount) });
}

/** Turns integrations.bolt on, keeping the rest of the config; its settings, or why it couldn't. */
async function enableBolt(orgId: string, actor: string): Promise<{ settings: IntegrationsSection['bolt'] } | string> {
  const row = await getLatestOrgConfigVersion(orgId);
  if (!row) return 'the org config has no saved version yet.';
  if (row.schemaVersion !== ORG_CONFIG_SCHEMA_VERSION) return 'the org config was saved under another schema version.';
  const current = storedIntegrations(row.orgYaml).bolt;
  // Raw as stored; boltAccess counts a flag only when it is exactly true, as the schema has it.
  if (current && current.settings.enabled !== false) return { settings: current.settings as IntegrationsSection['bolt'] };
  const settings = { ...current?.settings, enabled: true };
  const orgYaml = setIntegrationInOrgYaml(row.orgYaml, 'bolt', { settings });
  const files = { orgYaml, semanticYaml: row.semanticYaml, knowledgeMd: row.knowledgeMd };
  try {
    parseOrgConfigFiles(files);
    const saved = await saveOrgConfigIfLatest(orgId, { ...files, actor, note: 'connector settings: bolt (connected)' }, row.version);
    if (!saved) return 'the org config changed while connecting.';
    await recordAuditEventBestEffort({ orgId, actorEmail: actor, action: 'connector.update', target: 'bolt', metadata: { enabled: true, version: saved.version } });
    return { settings: settings as IntegrationsSection['bolt'] };
  } catch (err) {
    console.error('[bolt-oauth] enabling the connector failed:', err instanceof Error ? err.message : err);
    return 'saving the org config failed.';
  }
}
