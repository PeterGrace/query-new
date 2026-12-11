import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDocument } from 'yaml';

const ORG = 'org-a';

// Stored config must stay readable across app versions: a rollback, a rolling
// deploy or previews sharing one database put a version saved by one build in
// front of another. These tests read stored versions through the real read
// path (current.ts), with only the database row mocked.

vi.mock('@/lib/db/pg-notify', () => ({ subscribeToOrgConfigChanges: () => () => {} }));

type Row = { version: number; schemaVersion: number; orgYaml: string; semanticYaml: string; knowledgeMd: string };
let latest: Row | null = null;
vi.mock('./store', () => ({ getLatestOrgConfigVersion: async () => latest }));

const current = await import('./current');
const { getCatalogScope, resolveCatalogScope } = await import('./catalog');
const { getDefaultWarehouseFingerprint } = await import('@/lib/warehouse/adapters/snowflake/resolve');
const { parseOrgConfigFiles } = await import('./loader');
const { readOrgConfigPack } = await import('./pack');
const { ORG_CONFIG_SCHEMA_VERSION } = await import('./schema');

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
// A full pack: every section a feature reads.
const packFiles = readOrgConfigPack(path.join(repoRoot, 'src/lib/org-config/__fixtures__/packs/example'));

const SECTIONS = ['org', 'auth', 'branding', 'warehouse', 'catalog', 'doctrine', 'llm', 'integrations', 'semantic', 'knowledge'] as const;

function store(files: { orgYaml?: string; semanticYaml?: string; knowledgeMd?: string }, schemaVersion = ORG_CONFIG_SCHEMA_VERSION) {
  latest = { version: (latest?.version ?? 0) + 1, schemaVersion, orgYaml: '', semanticYaml: '', knowledgeMd: '', ...files };
  current.invalidateOrgConfigCache();
}

/** Every feature's getter, by what it serves. */
const getters = {
  llm: () => current.getOrgLlmSection(ORG),
  auth: () => current.getOrgAuthSections(ORG),
  branding: () => current.getOrgBrandingSections(ORG),
  catalogScope: () => getCatalogScope(ORG),
  warehouse: () => getDefaultWarehouseFingerprint(ORG),
  semantic: () => current.getOrgSection(ORG, 'semantic'),
  doctrine: () => current.getOrgSection(ORG, 'doctrine'),
  wholeConfig: () => current.getOrgConfig(ORG),
};

async function failingGetters(): Promise<string[]> {
  const outcomes = await Promise.allSettled(Object.values(getters).map((get) => get()));
  return Object.keys(getters).filter((_, i) => outcomes[i].status === 'rejected');
}

/** org.yaml with `value` set at `at`, edited as YAML so the rest stays byte-for-byte. */
function withOrgValue(orgYaml: string, at: (string | number)[], value: unknown): string {
  const doc = parseDocument(orgYaml);
  doc.setIn(at, value);
  return doc.toString();
}

beforeEach(() => {
  latest = null;
  current.invalidateOrgConfigCache();
});

describe('a version saved by a newer build', () => {
  // The current pack plus what a newer build might add: keys in several
  // sections, a whole new section, and a higher schema version.
  function newerPack(): Row {
    let orgYaml = packFiles.orgYaml!;
    for (const at of [['org', 'newSetting'], ['llm', 'newKnob'], ['branding', 'newThing'], ['warehouse', 'newOption'], ['catalog', 'newRule'], ['integrations', 'newConnector']]) {
      orgYaml = withOrgValue(orgYaml, at, { enabled: true });
    }
    orgYaml = withOrgValue(orgYaml, ['connectors'], { warehouse: { type: 'bigquery' } });
    const semantic = parseDocument(packFiles.semanticYaml!);
    semantic.setIn(['cubes', 0, 'newField'], 'x');
    return { version: 1, schemaVersion: ORG_CONFIG_SCHEMA_VERSION + 1, orgYaml, semanticYaml: semantic.toString(), knowledgeMd: packFiles.knowledgeMd! };
  }

  it('serves every section this build knows, exactly as the pack has them', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pack = parseOrgConfigFiles(packFiles);
    latest = newerPack();

    expect(await failingGetters()).toEqual([]);
    expect(await current.getOrgConfig(ORG)).toEqual(pack);
    expect(await current.getPromptConfig(ORG)).toEqual(pack);
    for (const name of SECTIONS) {
      expect(await current.getOrgSection(ORG, name), name).toEqual(name === 'semantic' ? pack.semantic : name === 'knowledge' ? pack.knowledge : pack.org[name]);
    }
    expect(await getCatalogScope(ORG)).toEqual(resolveCatalogScope(pack, true));
  });
});

describe('a version saved under schema 1', () => {
  it('serves sign-in and the org section when its starter questions are over the newer limits', async () => {
    const starterQuestions = [...Array.from({ length: 9 }, (_, i) => `Question ${i}?`), 'question 0?', 'x'.repeat(201)];
    store({ ...packFiles, orgYaml: withOrgValue(packFiles.orgYaml!, ['org', 'starterQuestions'], starterQuestions) }, 1);
    expect(await failingGetters()).toEqual([]);
    expect((await current.getOrgSection(ORG, 'org'))?.starterQuestions).toEqual(starterQuestions.slice(0, 8));
  });
});

describe('a section that is invalid under this build', () => {
  // Broken one at a time; each fails its own feature (and the whole config,
  // which the prompts need), never an unrelated one.
  it.each([
    ['llm', ['llm', 'provider'], 'vertex', ['llm', 'wholeConfig']],
    ['branding', ['branding', 'logoUrl'], 'http://insecure.example/logo.png', ['branding', 'wholeConfig']],
    ['catalog', ['catalog', 'answerSurface', 'schemas'], [], ['catalogScope', 'wholeConfig']],
    // The catalog scope resolves bare table names against the connection, so it needs the warehouse too.
    ['warehouse', ['warehouse', 'account'], '', ['catalogScope', 'warehouse', 'wholeConfig']],
    ['doctrine', ['doctrine', 'defaultWindowDays'], 'soon', ['doctrine', 'wholeConfig']],
    ['auth', ['auth', 'providers', 0, 'type'], 'saml', ['auth', 'wholeConfig']],
  ] as const)('%s fails only what reads it', async (_name, at, value, failing) => {
    store({ ...packFiles, orgYaml: withOrgValue(packFiles.orgYaml!, [...at], value) });
    expect(await failingGetters()).toEqual(failing);
  });

  it('semantic.yaml fails only what reads it', async () => {
    store({ ...packFiles, semanticYaml: 'cubes: notAList\n' });
    expect(await failingGetters()).toEqual(['semantic', 'wholeConfig']);
  });
});
