import { NextResponse } from 'next/server';
import { z } from 'zod';
import { CheckTimeoutError, createCheckLimiter, withTimeout } from '@/lib/agent/connectors/check-settings';
import { listServerTools, serverToolDefinitions, type McpServerConfig } from '@/lib/agent/tools/mcp';
import { requireAdmin } from '@/lib/auth/require-admin';
import { HostRefusedError } from '@/lib/net/host-policy';
import { validateIntegrationSettings } from '@/lib/org-config/connector-form';
import { OrgSecretError, resolveSecretRef } from '@/lib/org-config/secrets';
import { hostPolicyForOrg } from '@/lib/orgs/platform';
import { readJson } from '../../../shared';

// POST: Settings → Admin → Connectors' "Test" for one server of
// integrations.mcp, as submitted, unsaved: validates it, then connects and
// runs tools/list under the org's host policy (tools/mcp.ts). Answers with
// the tools a web chat run would get, never the credential. A POST, so the
// same-origin check (src/proxy.ts) applies; rate limited per admin, since
// each test reaches a host the admin picks.

const MCP_CONNECTOR = 'mcp';
const TEST_TIMEOUT_MS = 10_000;
/** Longest error text sent back: a server's error body is quoted in the SDK's message. */
const MAX_ERROR_CHARS = 300;
const allowTest = createCheckLimiter();
const BodySchema = z.strictObject({ server: z.record(z.string(), z.unknown()) });

export async function POST(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;
  if ((await params).name !== MCP_CONNECTOR) return NextResponse.json({ error: 'Only the mcp connector has servers to test' }, { status: 404 });

  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = BodySchema.safeParse(json.body);
  if (!body.success) return NextResponse.json({ error: 'Body must be {"server": object}' }, { status: 400 });

  // Validated as the only server of an enabled section, as saving would.
  const valid = validateIntegrationSettings(MCP_CONNECTOR, { enabled: true, servers: [body.data.server] });
  if (!valid.ok) {
    const issues = valid.issues.map((i) => ({ path: i.path.replace(/^servers\.0\.?/, ''), message: i.message }));
    return NextResponse.json({ ok: false, issues, error: null, tools: [] });
  }
  const server = (valid.settings as { servers: McpServerConfig[] }).servers[0];

  if (!allowTest(admin.email)) {
    return NextResponse.json({ error: 'Too many tests. Wait a minute and try again.' }, { status: 429, headers: { 'Retry-After': '60' } });
  }

  try {
    const listed = await withTimeout(
      listServerTools({ server, secrets: (ref) => resolveSecretRef(ref, orgId), hostPolicy: hostPolicyForOrg(orgId) }, { timeoutMs: TEST_TIMEOUT_MS }),
      TEST_TIMEOUT_MS,
    );
    const tools = serverToolDefinitions(server, listed, { writes: true }).map((d) => ({ name: d.tool.name, readOnly: d.readOnly }));
    return NextResponse.json({ ok: true, issues: [], error: null, listed: listed.length, tools });
  } catch (err) {
    // The secrets store's and the host policy's messages name a reference or a host, never a value or an address.
    const message =
      err instanceof CheckTimeoutError || err instanceof OrgSecretError || err instanceof HostRefusedError
        ? err.message
        : `Could not list the server's tools: ${err instanceof Error ? err.message : 'unknown error'}`;
    return NextResponse.json({ ok: false, issues: [], error: message.slice(0, MAX_ERROR_CHARS), tools: [] });
  }
}
