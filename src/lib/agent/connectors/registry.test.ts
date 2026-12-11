import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrgConfigSchema, type OrgConfig } from '@/lib/org-config/schema';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { DASHBOARD_DATA_SOURCE_TOOLS } from '@/lib/dashboards/data-sources';
import { ANALYSIS_CONNECTORS } from './analysis';
import { CONNECTOR_ACTIVITY_LABELS } from './activity-labels';
import {
  ALL_CONNECTOR_TYPES,
  builderTools,
  certificationFixTools,
  certificationReviewTools,
  chatTools,
  paperChatTools,
  CONNECTORS,
  concurrencySafeToolNames,
  connectorForTool,
  dashboardTools,
  getConnector,
} from './registry';
import { DASHBOARD_SURFACE, surfaceConnectorTypes } from './surfaces';
import type { ConnectorSections, ConnectorType } from './types';

// The build's pack connectors are a neutral pack's (example-db), whatever pack it compiles in.
vi.mock('@org-pack/connectors', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('@org-pack/connector-prompts', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('#org-pack/connector-config', () => import('@/lib/org-config/__fixtures__/example-pack'));

const root = new URL('../../../../', import.meta.url);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, root)), 'utf8');

const EXAMPLE_PACK_DIR = 'src/lib/org-config/__fixtures__/packs';
const readExample = (file: string) => read(`${EXAMPLE_PACK_DIR}/example/${file}`);
const emptyConfig: OrgConfig = OrgConfigSchema.parse({});
// Example Co's pack, with its pack connector's section (integrations is the last section of its org.yaml).
const examplePack: OrgConfig = parseOrgConfigFiles({
  orgYaml: `${readExample('org.yaml')}  exampleDb:\n    connectionStringRef: env:EXAMPLE_DB_URL\n`,
  semanticYaml: readExample('semantic.yaml'),
  knowledgeMd: readExample('knowledge.md'),
});
// Example Co's pack declared by name, as ORG_CONFIG_PACK names it with no config stored.
function declareExamplePack(): void {
  vi.stubEnv('QN_PACKS_DIR', EXAMPLE_PACK_DIR);
  vi.stubEnv('ORG_CONFIG_PACK', 'example');
}

// Declares a pack with this org.yaml: packs/fixture under a temp app root.
function declarePack(orgYaml: string): void {
  const appRoot = mkdtempSync(path.join(tmpdir(), 'qn-pack-'));
  mkdirSync(path.join(appRoot, 'packs', 'fixture'), { recursive: true });
  writeFileSync(path.join(appRoot, 'packs', 'fixture', 'org.yaml'), orgYaml);
  vi.spyOn(process, 'cwd').mockReturnValue(appRoot);
  vi.stubEnv('ORG_CONFIG_PACK', 'fixture');
}
const REQUESTS_OFF_PACK = 'integrations:\n  linear:\n    apiKeyRef: env:LINEAR_API_KEY\n    enableDataRequests: false\n    requestTeamKey: DAT\n    requestLabel: query-new\n';

// Labels for tools that no longer exist, kept so older activity still reads well.
const RETIRED_LABELS = new Set(['get_contact_conversations']);

describe('connector registry', () => {
  it('gives every tool exactly one connector', () => {
    const seen = new Map<string, string>();
    for (const c of CONNECTORS) {
      for (const t of c.tools) {
        expect(seen.get(t.name), `${t.name} is in ${seen.get(t.name)} and ${c.type}`).toBeUndefined();
        seen.set(t.name, c.type);
        expect(connectorForTool(t.name)).toBe(c);
      }
    }
    expect(new Set(CONNECTORS.map((c) => c.type)).size).toBe(CONNECTORS.length);
  });

  it('puts every tool on at least one run mode', () => {
    const offered = new Set(
      [chatTools, paperChatTools, dashboardTools, certificationFixTools, certificationReviewTools, builderTools]
        .map((tools) => tools(ALL_CONNECTOR_TYPES))
        .flat()
        .map((t) => t.name),
    );
    for (const c of CONNECTORS) for (const t of c.tools) expect(offered.has(t.name), `${t.name} is never offered`).toBe(true);
  });

  it('only marks its own tools concurrency-safe', () => {
    for (const c of CONNECTORS) {
      const own = new Set(c.tools.map((t) => t.name));
      for (const name of c.concurrencySafe ?? []) expect(own.has(name), `${c.type}: ${name}`).toBe(true);
    }
    expect(new Set(concurrencySafeToolNames()).size).toBe(concurrencySafeToolNames().length);
  });

  it('labels each connector\'s own tools only', () => {
    for (const [type, labels] of Object.entries(CONNECTOR_ACTIVITY_LABELS)) {
      const own = new Set(getConnector(type as ConnectorType).tools.map((t) => t.name));
      for (const name of Object.keys(labels ?? {})) {
        expect(own.has(name) || RETIRED_LABELS.has(name), `${type} labels ${name}`).toBe(true);
      }
    }
  });

  it('declares data sources only for its own tools, on the dashboard surface', () => {
    const onDashboard = new Set(surfaceConnectorTypes(DASHBOARD_SURFACE));
    for (const c of CONNECTORS) {
      if (!c.dataSources?.length) continue;
      expect(ANALYSIS_CONNECTORS, `${c.type} has data sources but is not an analysis connector`).toContain(c);
      expect(onDashboard.has(c.type), `${c.type} has data sources but is not on the dashboard`).toBe(true);
      const own = new Set(c.tools.map((t) => t.name));
      for (const ds of c.dataSources) expect(own.has(ds.tool), `${c.type}: ${ds.tool}`).toBe(true);
    }
    expect(DASHBOARD_DATA_SOURCE_TOOLS).toEqual([
      'query_example_db',
      'mintlify_get_page_views',
      'mintlify_get_unique_visitors',
      'list_recent_conversations',
      'list_linear_issues',
      'list_linear_projects',
    ]);
  });

  // src/lib/tool-activity.ts ships to the browser: the label table may not pull
  // in any connector's server code.
  it('keeps the activity labels browser-safe', () => {
    for (const file of ['activity-labels.ts', 'types.ts']) {
      const imports = read(`src/lib/agent/connectors/${file}`).split('\n').filter((l) => l.startsWith('import '));
      for (const line of imports) expect(line, file).toMatch(/^import type /);
    }
  });

  it('contributes no prompt text yet (the prompts own it)', () => {
    for (const cfg of [emptyConfig, examplePack]) {
      for (const c of CONNECTORS) expect(c.promptSection(cfg), c.type).toBeUndefined();
    }
  });
});

describe('connector health', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const ENV = [
    'SNOWFLAKE_ACCOUNT', 'SNOWFLAKE_USERNAME', 'SNOWFLAKE_TOKEN', 'SNOWFLAKE_PASSWORD',
    'GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY', 'GITHUB_PERSONAL_ACCESS_TOKEN',
    'LINEAR_API_KEY', 'LINEAR_DATA_TEAM_KEY', 'SENTRY_PAT', 'SENTRY_ORG_SLUG', 'FRONT_TOOL_CALL_TOKEN', 'ORG_CONFIG_PACK', 'MINTLIFY_TOKEN', 'MINTLIFY_PRODUCT_ID',
    'INCIDENT_IO_API_KEY', 'STRIPE_RESTRICTED_KEY', 'EXAMPLE_DB_URL',
    'ANSWER_SURFACE_DATABASE', 'ANSWER_SURFACE_SCHEMAS',
  ];
  const clearEnv = () => ENV.forEach((name) => vi.stubEnv(name, ''));
  // `stored` as loadConnectorSetup() reads it; undefined = no config stored.
  const healthOf = async (stored: ConnectorSections | undefined) =>
    Object.fromEntries(await Promise.all(CONNECTORS.map(async (c) => [c.type, await c.health(stored, true)] as const)));
  const orgSections = (orgYaml: string) => parseOrgConfigFiles({ orgYaml }).org;
  const emptyStored = orgSections('');
  const packStored = examplePack.org;

  it('reports integrations unconfigured with no config and no env', async () => {
    clearEnv();
    const health = await healthOf(undefined);
    expect(health.linear).toEqual({ status: 'unconfigured', source: 'env', missing: ['LINEAR_API_KEY'] });
    expect(health.snowflake).toEqual({
      status: 'unconfigured',
      source: 'env',
      missing: ['SNOWFLAKE_ACCOUNT', 'SNOWFLAKE_USERNAME', 'SNOWFLAKE_TOKEN or SNOWFLAKE_PASSWORD'],
    });
    expect(health.dbt.missing).toEqual(['GITHUB_APP_ID + GITHUB_APP_PRIVATE_KEY or GITHUB_PERSONAL_ACCESS_TOKEN']);
    expect(health.scoping).toEqual({ status: 'unconfigured', source: 'env', missing: ['ANSWER_SURFACE_DATABASE', 'ANSWER_SURFACE_SCHEMAS'] });
    expect(health.charts).toEqual({ status: 'ok', source: 'builtin' });
    expect(health.dashboard).toEqual({ status: 'ok', source: 'builtin' });
  });

  it('falls back to the env the tools read when no config is stored', async () => {
    clearEnv();
    vi.stubEnv('LINEAR_API_KEY', 'lin_x');
    vi.stubEnv('GITHUB_PERSONAL_ACCESS_TOKEN', 'ghp_x');
    vi.stubEnv('SNOWFLAKE_ACCOUNT', 'acct');
    vi.stubEnv('SNOWFLAKE_USERNAME', 'svc');
    vi.stubEnv('SNOWFLAKE_PASSWORD', 'pw');
    vi.stubEnv('ANSWER_SURFACE_DATABASE', 'REPORTING');
    vi.stubEnv('ANSWER_SURFACE_SCHEMAS', 'marts,sales');
    const health = await healthOf(undefined);
    expect(health.linear).toEqual({ status: 'ok', source: 'env' });
    expect(health.scoping).toEqual({ status: 'ok', source: 'env' });
    expect(health.dbt).toEqual({ status: 'ok', source: 'env' });
    expect(health.snowflake).toEqual({ status: 'ok', source: 'env' });
    expect(health.sentry.status).toBe('unconfigured');
  });

  it('ignores the env once a config is stored: no section means no tools', async () => {
    clearEnv();
    vi.stubEnv('SENTRY_PAT', 'sntrys_x');
    vi.stubEnv('LINEAR_API_KEY', 'lin_x');
    vi.stubEnv('SNOWFLAKE_ACCOUNT', 'acct');
    vi.stubEnv('SNOWFLAKE_USERNAME', 'svc');
    vi.stubEnv('SNOWFLAKE_PASSWORD', 'pw');
    const health = await healthOf(emptyStored);
    expect(health.sentry).toEqual({ status: 'unconfigured', source: 'org-config' });
    expect(health.linear).toEqual({ status: 'unconfigured', source: 'org-config' });
    // Except the warehouse: with no warehouse section the connection still
    // comes from the env (resolveWarehouseCredentials), so its health does too.
    expect(health.snowflake).toEqual({ status: 'ok', source: 'env' });
    expect(health.charts).toEqual({ status: 'ok', source: 'builtin' });
  });

  it('reads the org config first: a full pack', async () => {
    clearEnv();
    const health = await healthOf(packStored);
    for (const type of ['dbt', 'linear', 'data-requests', 'front', 'incident-io', 'example-db', 'scoping', 'snowflake'] as const) {
      expect(health[type], type).toEqual({ status: 'ok', source: 'org-config' });
    }
    // The pack has no sentry section, nor, without its exampleDb section, its own connector's.
    expect(health.sentry).toEqual({ status: 'unconfigured', source: 'org-config' });
    const withoutExampleDb = orgSections(readExample('org.yaml'));
    expect((await healthOf(withoutExampleDb))['example-db']).toEqual({ status: 'unconfigured', source: 'org-config' });
    // The pack leaves Mintlify to its env this release (see connectors/mintlify.ts).
    expect(health.mintlify).toEqual({ status: 'unconfigured', source: 'env', missing: ['MINTLIFY_TOKEN', 'MINTLIFY_PRODUCT_ID'] });
  });

  it('reports an integration the config turns off as disabled', async () => {
    clearEnv();
    vi.stubEnv('LINEAR_API_KEY', 'lin_x');
    const health = await healthOf(orgSections('integrations:\n  linear:\n    enabled: false\n'));
    expect(health.linear).toEqual({ status: 'disabled', source: 'org-config' });
  });

  it('turns data requests on only with Linear, enableDataRequests and a team and label', async () => {
    clearEnv();
    expect((await healthOf(undefined))['data-requests']).toEqual({
      status: 'unconfigured',
      source: 'env',
      missing: ['LINEAR_API_KEY', 'LINEAR_DATA_TEAM_KEY', 'integrations.linear.requestLabel (ORG_CONFIG_PACK)'],
    });
    vi.stubEnv('LINEAR_API_KEY', 'lin_x');
    vi.stubEnv('LINEAR_DATA_TEAM_KEY', 'DAT');
    declareExamplePack();
    expect((await healthOf(undefined))['data-requests']).toEqual({ status: 'ok', source: 'env' });

    const linear = 'integrations:\n  linear:\n    apiKeyRef: secret:L\n';
    expect((await healthOf(emptyStored))['data-requests']).toEqual({ status: 'unconfigured', source: 'org-config' });
    expect((await healthOf(orgSections(linear)))['data-requests']).toEqual({ status: 'disabled', source: 'org-config' });
    const requests = `${linear}    enableDataRequests: true\n    requestTeamKey: ANA\n    requestLabel: ask\n`;
    expect((await healthOf(orgSections(requests)))['data-requests']).toEqual({ status: 'ok', source: 'org-config' });
    expect((await healthOf(orgSections(`${requests}    enabled: false\n`)))['data-requests']).toEqual({ status: 'disabled', source: 'org-config' });
  });

  it('with no config stored, keeps data requests off when the declared pack turns them off', async () => {
    clearEnv();
    vi.stubEnv('LINEAR_API_KEY', 'lin_x');
    vi.stubEnv('LINEAR_DATA_TEAM_KEY', 'DAT');
    declarePack(REQUESTS_OFF_PACK);
    expect((await healthOf(undefined))['data-requests']).toEqual({ status: 'disabled', source: 'env' });
    // Linear itself stays on: only filing is off.
    expect((await healthOf(undefined)).linear).toEqual({ status: 'ok', source: 'env' });
  });

  it('with no config stored, needs SENTRY_ORG_SLUG for Sentry and a declared pack inbox for Front', async () => {
    clearEnv();
    vi.stubEnv('SENTRY_PAT', 'sntrys_x');
    vi.stubEnv('FRONT_TOOL_CALL_TOKEN', 'front_x');
    let health = await healthOf(undefined);
    expect(health.sentry).toEqual({ status: 'unconfigured', source: 'env', missing: ['SENTRY_ORG_SLUG'] });
    expect(health.front).toEqual({ status: 'unconfigured', source: 'env', missing: ['integrations.front.inboxIds (ORG_CONFIG_PACK)'] });
    vi.stubEnv('SENTRY_ORG_SLUG', 'acme');
    declareExamplePack();
    health = await healthOf(undefined);
    expect(health.sentry).toEqual({ status: 'ok', source: 'env' });
    expect(health.front).toEqual({ status: 'ok', source: 'env' });
  });

  const lineageDbt = 'integrations:\n  dbt:\n    repo: acme/dbt\n    tokenRef: secret:T\n';
  const noManifestSource = ['integrations.dbt.manifestArtifact or integrations.dbt.manifestPath'];

  it.each([
    ['a dbt section without a manifest source', () => orgSections(lineageDbt), { status: 'unconfigured', source: 'org-config', missing: noManifestSource }],
    ['manifestArtifact', () => orgSections(`${lineageDbt}    manifestArtifact: dbt-prod-manifest\n`), { status: 'ok', source: 'org-config' }],
    ['manifestPath', () => orgSections(`${lineageDbt}    manifestPath: target/manifest.json\n`), { status: 'ok', source: 'org-config' }],
    ['dbt disabled', () => orgSections(`${lineageDbt}    manifestPath: target/manifest.json\n    enabled: false\n`), { status: 'disabled', source: 'org-config' }],
    ['no dbt section', () => emptyStored, { status: 'unconfigured', source: 'org-config' }],
    ['a full pack stored', () => packStored, { status: 'unconfigured', source: 'org-config', missing: noManifestSource }],
  ])('reports dbt lineage health from the stored config with %s', async (_, stored, expected) => {
    clearEnv();
    expect((await healthOf(stored()))['dbt-lineage']).toEqual(expected);
  });

  it('with no config stored and no pack source, reports dbt lineage unconfigured', async () => {
    clearEnv();
    vi.stubEnv('GITHUB_PERSONAL_ACCESS_TOKEN', 'ghp_x');
    expect((await healthOf(undefined))['dbt-lineage']).toEqual({ status: 'unconfigured', source: 'env', missing: noManifestSource });
  });

  it('with no config stored, takes the dbt lineage manifest source from the declared pack', async () => {
    clearEnv();
    vi.stubEnv('GITHUB_PERSONAL_ACCESS_TOKEN', 'ghp_x');
    declarePack('integrations:\n  dbt:\n    repo: acme/dbt\n    tokenRef: env:GITHUB_PERSONAL_ACCESS_TOKEN\n    manifestArtifact: dbt-prod-manifest\n');
    expect((await healthOf(undefined))['dbt-lineage']).toEqual({ status: 'ok', source: 'env' });
  });

  it("with no config stored, does not give another org the declared pack's dbt lineage source", async () => {
    clearEnv();
    vi.stubEnv('GITHUB_PERSONAL_ACCESS_TOKEN', 'ghp_x');
    declarePack('integrations:\n  dbt:\n    repo: acme/dbt\n    tokenRef: env:GITHUB_PERSONAL_ACCESS_TOKEN\n    manifestArtifact: dbt-prod-manifest\n');
    expect((await getConnector('dbt-lineage').health(undefined, false)).status).toBe('unconfigured');
  });

  it('keeps the scope check on the ANSWER_SURFACE_* env until a config sets an answer surface', async () => {
    clearEnv();
    vi.stubEnv('ANSWER_SURFACE_DATABASE', 'REPORTING');
    vi.stubEnv('ANSWER_SURFACE_SCHEMAS', ' , ');
    expect((await healthOf(emptyStored)).scoping).toEqual({ status: 'unconfigured', source: 'env', missing: ['ANSWER_SURFACE_SCHEMAS'] });
    vi.stubEnv('ANSWER_SURFACE_SCHEMAS', 'marts');
    expect((await healthOf(emptyStored)).scoping).toEqual({ status: 'ok', source: 'env' });
  });
});
