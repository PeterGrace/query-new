import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { ORG_CONFIG_SCHEMA_VERSION } from '@/lib/org-config/schema';

/**
 * GET oauth/callback over mocked Bolt and org config store: the tool count it
 * reports is what a web chat run gets after the read-only gate, not
 * everything Bolt lists.
 */

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => ({ email: 'admin@acme.com', profileId: 'p-1', orgId: SINGLE_ORG_ID }) }));
const recordAuditEventBestEffort = vi.hoisted(() => vi.fn(async (_event: unknown) => {}));
vi.mock('@/lib/audit', () => ({ recordAuditEventBestEffort }));
vi.mock('@/lib/org-config/store', () => ({ getLatestOrgConfigVersion: vi.fn(), saveOrgConfigIfLatest: vi.fn() }));
const listBoltTools = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agent/tools/bolt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent/tools/bolt')>()),
  completeBoltAuthorization: vi.fn(async () => {}),
  listBoltTools,
  orgBoltStateStore: () => ({}),
}));

const { GET } = await import('./route');
const store = await import('@/lib/org-config/store');

const ORG_YAML = '# Acme\norg:\n  id: acme\n  displayName: Acme\n';
const object = { type: 'object' as const, properties: {} };
const BOLT_TOOLS = [
  { name: 'list_projects', inputSchema: object, annotations: { readOnlyHint: true } },
  { name: 'create_project', inputSchema: object, annotations: { readOnlyHint: false } },
  { name: 'publish_project', inputSchema: object },
];

function row(orgYaml: string) {
  return { id: 'id', version: 4, orgYaml, semanticYaml: '', knowledgeMd: 'notes', evalsYaml: '', orgId: SINGLE_ORG_ID, schemaVersion: ORG_CONFIG_SCHEMA_VERSION, createdAt: new Date(), createdBy: 'admin@acme.com', note: null };
}

async function callback(): Promise<string | null> {
  const res = await GET(new Request('http://localhost:3000/api/admin/connectors/bolt/oauth/callback?code=c&state=s'), { params: Promise.resolve({ name: 'bolt' }) });
  return res.headers.get('location');
}

beforeEach(() => {
  listBoltTools.mockReset().mockResolvedValue(BOLT_TOOLS);
  recordAuditEventBestEffort.mockClear();
  vi.mocked(store.saveOrgConfigIfLatest).mockReset().mockResolvedValue({ version: 5 } as never);
  vi.mocked(store.getLatestOrgConfigVersion).mockReset().mockResolvedValue(row(`${ORG_YAML}integrations:\n  bolt:\n    enabled: true\n`) as never);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('GET oauth/callback', () => {
  it("reports the tools a web chat run gets: the read-only ones, and Bolt's full count only in the audit", async () => {
    expect(await callback()).toBe('/settings/admin/connectors?bolt=connected&tools=1');
    expect(recordAuditEventBestEffort).toHaveBeenCalledWith(expect.objectContaining({ action: 'connector.oauth_connect', metadata: { tools: 3, webChatTools: 1 } }));
  });

  it('reports 0 when Bolt marks none of its tools read-only', async () => {
    listBoltTools.mockResolvedValue(BOLT_TOOLS.slice(1));
    expect(await callback()).toBe('/settings/admin/connectors?bolt=connected&tools=0');
  });

  it('counts the write tools too with allowWrites', async () => {
    vi.mocked(store.getLatestOrgConfigVersion).mockResolvedValue(row(`${ORG_YAML}integrations:\n  bolt:\n    allowWrites: true\n`) as never);
    expect(await callback()).toBe('/settings/admin/connectors?bolt=connected&tools=3');
  });

  it('counts under the settings it just turned on, when Bolt was not on yet', async () => {
    vi.mocked(store.getLatestOrgConfigVersion).mockResolvedValue(row(ORG_YAML) as never);
    expect(await callback()).toBe('/settings/admin/connectors?bolt=connected&tools=1');
    expect(store.saveOrgConfigIfLatest).toHaveBeenCalledOnce();
  });

  it('says listing failed when tools/list does', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    listBoltTools.mockRejectedValue(new Error('Bolt is down'));
    expect(await callback()).toBe('/settings/admin/connectors?bolt=no_tools');
  });
});
