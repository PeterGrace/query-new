/**
 * Golden prompts for a full pack: the system prompt each agent mode sends,
 * frozen as text under __golden__/example/, rendered from the neutral Example Co
 * fixture pack (src/lib/org-config/__fixtures__/packs/example) with every
 * built-in integration it configures and one pack connector (example-db, from
 * src/lib/org-config/__fixtures__/example-pack.ts), so the text shows where each
 * connector's prompt lands. They must only change intentionally: review the
 * diff, then update with `npx vitest run src/lib/agent/prompts/example-golden.test.ts -u`.
 *
 * Every way an install renders them must reproduce these files byte for byte:
 * from the pack; with no saved config, where run.ts falls back to the pack
 * ORG_CONFIG_PACK declares; and from a store that holds an earlier version of
 * the pack, once bootstrap has run. With codemode on (production's default) and
 * off. acme-golden.test.ts covers the Acme pack, which has no integrations.
 *
 * What is frozen is the system prompt zidane sends as is: the mode prompt plus
 * the codemode section, composed by the functions run.ts uses. Per-run sections
 * (dashboard state, certification brief, open workflow, participants) come from
 * the database and are not here.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { bootstrapOrgConfigPack, PACK_ACTOR } from '@/lib/org-config/bootstrap';
import { getPromptConfig, invalidateOrgConfigCache } from '@/lib/org-config/current';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import type { SaveOrgConfigInput } from '@/lib/org-config/store';
import { builderSystemPrompt } from '../builder-prompt';
import { certificationReviewSystemPrompt } from '../certification-prompt';
import { dashboardDrilldownSystemPrompt, dashboardSystemPrompt } from '../dashboard-prompt';
import { withCodemodeSection, type CodemodeMode, type CodemodeVariant } from '../zidane/codemode';
import { composeSystemPrompt } from '../zidane/system-prompt';
import { ALL_CONNECTOR_TYPES } from '../connectors/registry';
import { enabledConnectors, loadConnectorSetup } from '../connectors/setup';
import { analyticsSystemPrompt, chatConfigProposalSection } from './chat';
import { monitorSystemPrompt } from './monitor';
import { STORY_PROMPT_SECTION } from './story';
import type { EnabledConnectors, PromptConfig } from './types';

// The build's pack connectors are the neutral pack's, whatever pack it compiles in.
vi.mock('@org-pack/connectors', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('@org-pack/connector-prompts', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('#org-pack/connector-config', () => import('@/lib/org-config/__fixtures__/example-pack'));

// The deployment env the prompts must not read once a config is saved; with no
// saved config only GITHUB_DBT_REPO reaches the text, so it matches the pack there.
const DEPLOYMENT_ENV = {
  GITHUB_DBT_REPO: 'example-co/analytics-dbt',
  ANSWER_SURFACE_DATABASE: 'EXAMPLE_MARTS',
  ANSWER_SURFACE_SCHEMAS: 'marts,sales,support,finance,product',
  SNOWFLAKE_DATABASE: 'EXAMPLE_MARTS',
  SNOWFLAKE_SCHEMA: 'MARTS',
  LINEAR_DATA_TEAM_KEY: 'DATA',
  LLM_PROVIDER: 'bedrock',
  BEDROCK_INFERENCE_PROFILE: 'us',
  BEDROCK_BASE_URL: 'https://bedrock-runtime.us-east-1.amazonaws.com/anthropic',
};

// The connector credentials the deployment sets: with no saved config, which
// connectors the prompts describe depends on which are set, not on their values.
const DEPLOYMENT_SECRETS = Object.fromEntries(
  ['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY', 'GITHUB_PERSONAL_ACCESS_TOKEN', 'LINEAR_API_KEY', 'FRONT_TOOL_CALL_TOKEN', 'INCIDENT_IO_API_KEY', 'EXAMPLE_DB_URL'].map(
    (name) => [name, 'set'],
  ),
);

// The fixture pack plus its pack connector's integration, in a packs directory
// of its own: the fixture has none, so it parses under any CONNECTOR_PACK.
const packsDir = mkdtempSync(path.join(tmpdir(), 'example-golden-'));
const packDir = path.join(packsDir, 'example');
cpSync(path.join(process.cwd(), 'src/lib/org-config/__fixtures__/packs/example'), packDir, { recursive: true });
writeFileSync(path.join(packDir, 'org.yaml'), readFileSync(path.join(packDir, 'org.yaml'), 'utf8') + '  exampleDb:\n    connectionStringRef: env:EXAMPLE_DB_URL\n');
afterAll(() => rmSync(packsDir, { recursive: true, force: true }));
const readPack = (file: string) => readFileSync(path.join(packDir, file), 'utf8');
const PACK_ENV = { ORG_CONFIG_PACK: 'example', QN_PACKS_DIR: packsDir };

const EXAMPLE_PACK = parseOrgConfigFiles({ orgYaml: readPack('org.yaml'), semanticYaml: readPack('semantic.yaml'), knowledgeMd: readPack('knowledge.md') });

// The org config store, in memory: the stored versions, oldest first.
const store = vi.hoisted(() => ({
  versions: [] as { version: number; orgYaml: string; semanticYaml: string; knowledgeMd: string; createdBy: string }[],
}));
vi.mock('@/lib/db/pg-notify', () => ({ subscribeToOrgConfigChanges: () => {} }));
vi.mock('@/lib/org-config/store', () => {
  const append = (input: SaveOrgConfigInput) => {
    const row = {
      version: store.versions.length + 1,
      orgYaml: input.orgYaml ?? '',
      semanticYaml: input.semanticYaml ?? '',
      knowledgeMd: input.knowledgeMd ?? '',
      createdBy: input.actor,
    };
    store.versions.push(row);
    return row;
  };
  return {
    // One org: the deployment's own, which the bootstrap seeds and the prompts read.
    getLatestOrgConfigVersion: async () => store.versions.at(-1) ?? null,
    seedOrgConfigIfEmpty: async (_orgId: string, input: SaveOrgConfigInput) => (store.versions.length ? null : append(input)),
    saveOrgConfigIfLatest: async (_orgId: string, input: SaveOrgConfigInput, expected: number) =>
      store.versions.at(-1)?.version === expected ? append(input) : null,
  };
});

const FIXED_NOW = new Date('2026-01-15T12:00:00Z');

const MODES = ['chat', 'drilldown', 'dashboard', 'certification', 'builder', 'monitor'] as const;
const CODEMODES: CodemodeMode[] = ['only', 'off'];

/** The codemode section run.ts gives each mode. */
function codemodeVariant(mode: (typeof MODES)[number]): CodemodeVariant {
  return mode === 'builder' ? 'builder' : mode === 'monitor' ? 'analysis' : 'default';
}

/** File name per variant: codemode on is production's default, so it gets the plain name. */
function goldenName(mode: (typeof MODES)[number], codemode: CodemodeMode): string {
  return codemode === 'only' ? `${mode}.txt` : `${mode}.codemode-off.txt`;
}

// An earlier release of the pack, seeded by bootstrap: it had no knowledge.md yet.
const SEEDED_PACK_V1 = { version: 1, orgYaml: readPack('org.yaml'), semanticYaml: readPack('semantic.yaml'), knowledgeMd: '', createdBy: PACK_ACTOR };

/** What getPromptConfig() returns with `versions` stored, after the server-start bootstrap. */
async function promptConfigAfterBootstrap(versions: (typeof store.versions)[number][]): Promise<PromptConfig> {
  store.versions = [...versions];
  invalidateOrgConfigCache();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await bootstrapOrgConfigPack();
  return getPromptConfig(SINGLE_ORG_ID);
}

// With a saved config the prompts read it, not env: a value only env carries
// would show up in the text and fail the comparison.
// `connectors` is the run's enabled set (run.ts: loadConnectorSetup), resolved
// after `resolve` from the same store.
const SOURCES = {
  'the example pack': {
    resolve: async () => EXAMPLE_PACK,
    connectors: () => enabledConnectors(EXAMPLE_PACK.org, true),
    env: { ...DEPLOYMENT_ENV, GITHUB_DBT_REPO: 'env-only/must-not-reach-the-prompt' },
  },
  // Nothing saved yet (before bootstrap seeds, or never seeded): the declared
  // pack for the text, the env for which connectors are on.
  'no saved config': {
    resolve: async () => {
      store.versions = [];
      invalidateOrgConfigCache();
      return getPromptConfig(SINGLE_ORG_ID);
    },
    connectors: async () => (await loadConnectorSetup(SINGLE_ORG_ID)).enabled,
    env: { ...DEPLOYMENT_ENV, ...DEPLOYMENT_SECRETS, ...PACK_ENV },
  },
  'the previously seeded pack': {
    resolve: () => promptConfigAfterBootstrap([SEEDED_PACK_V1]),
    connectors: async () => (await loadConnectorSetup(SINGLE_ORG_ID)).enabled,
    env: { ...DEPLOYMENT_ENV, GITHUB_DBT_REPO: 'env-only/must-not-reach-the-prompt', ...PACK_ENV },
  },
} satisfies Record<
  string,
  { resolve: () => Promise<PromptConfig>; connectors: () => Promise<EnabledConnectors>; env: Record<string, string> }
>;
type SourceName = keyof typeof SOURCES;
const SOURCE_NAMES = Object.keys(SOURCES) as SourceName[];

/** Every variant's prompt, rendered for the config `resolve` returns, with `env` and the clock set. */
async function composeAll(
  { resolve, connectors: resolveConnectors }: Pick<(typeof SOURCES)[SourceName], 'resolve' | 'connectors'>,
  env: Record<string, string>,
  now: Date,
): Promise<Record<string, string>> {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const cfg = await resolve();
  const connectors = await resolveConnectors();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);

  // The mode → prompt choice in run.ts (executeRunZidane).
  const modePrompts: Record<(typeof MODES)[number], string> = {
    chat: analyticsSystemPrompt(cfg, connectors),
    drilldown: dashboardDrilldownSystemPrompt(cfg, connectors),
    dashboard: dashboardSystemPrompt(cfg, connectors),
    certification: certificationReviewSystemPrompt(cfg, connectors),
    builder: builderSystemPrompt(cfg),
    monitor: monitorSystemPrompt(cfg, connectors),
  };
  const out: Record<string, string> = {};
  for (const mode of MODES) {
    for (const codemode of CODEMODES) {
      out[goldenName(mode, codemode)] = composeSystemPrompt(withCodemodeSection(modePrompts[mode], codemode, codemodeVariant(mode)), []);
    }
  }
  // A monitor run with story blocks (run.ts appends the story section after the codemode one).
  out['monitor.story.txt'] = composeSystemPrompt(`${withCodemodeSection(modePrompts.monitor, 'only', 'analysis')}\n\n${STORY_PROMPT_SECTION}`, []);
  return out;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(SOURCE_NAMES)('golden system prompts from %s', (source) => {
  const { env } = SOURCES[source];
  const from = SOURCES[source];

  // The pack configures no Sentry, Mintlify, Stripe, GitHub, Bolt or MCP
  // servers, and no manifest for dbt lineage.
  it('turns on every connector the pack configures, its pack connector included, so the prompts describe their tools', async () => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    await from.resolve();
    const off = ['sentry', 'mintlify', 'stripe', 'dbt-lineage', 'github', 'bolt', 'mcp'];
    expect([...(await from.connectors())].sort()).toEqual([...ALL_CONNECTOR_TYPES].filter((c) => !off.includes(c)).sort());
    expect(await from.connectors()).toContain('example-db');
  });

  it.each([...MODES.flatMap((mode) => CODEMODES.map((codemode) => goldenName(mode, codemode))), 'monitor.story.txt'])('%s matches its golden file', async (name) => {
    const prompts = await composeAll(from, env, FIXED_NOW);
    await expect(prompts[name]).toMatchFileSnapshot(`./__golden__/example/${name}`);
  });

  // A monitor run reports on a timer: the report shape replaces the analysis workflow, memory and offers.
  it('the monitor prompt asks for a short report and leaves out what an unattended run must not do', async () => {
    const prompts = await composeAll(from, env, FIXED_NOW);
    for (const name of ['monitor.txt', 'monitor.codemode-off.txt', 'monitor.story.txt']) {
      expect(prompts[name], name).toContain('what changed');
      expect(prompts[name], name).toContain('Ask nothing');
      for (const absent of ['Do NOT skip phases', '/memories', 'Offering', 'tools.spawn', 'memory writes']) {
        expect(prompts[name], `${name}: ${absent}`).not.toContain(absent);
      }
    }
  });

  it('the direct Anthropic API gets the same text as Bedrock', async () => {
    const bedrock = await composeAll(from, env, FIXED_NOW);
    const direct = await composeAll(from, { ...env, LLM_PROVIDER: 'anthropic', BEDROCK_INFERENCE_PROFILE: '', BEDROCK_BASE_URL: '' }, FIXED_NOW);
    expect(direct).toEqual(bedrock);
  });

  it('the text does not depend on the date', async () => {
    const today = await composeAll(from, env, FIXED_NOW);
    const later = await composeAll(from, env, new Date('2031-07-04T03:21:00Z'));
    expect(later).toEqual(today);
  });
});

// Not a mode prompt: the per-run section run.ts adds for chat runs that have
// propose_config_edit (an admin of the run's org), frozen here all the same.
describe('per-run prompt sections', () => {
  it('config-proposals-section.txt matches its golden file', async () => {
    await expect(chatConfigProposalSection() + '\n').toMatchFileSnapshot('./__golden__/config-proposals-section.txt');
  });
});
