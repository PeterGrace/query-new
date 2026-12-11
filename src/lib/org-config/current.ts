import { subscribeToOrgConfigChanges } from '@/lib/db/pg-notify';
import { usesDeploymentSettings } from '@/lib/orgs/platform';
import {
  OrgConfigError,
  parseOrgConfigFiles,
  readStoredOrgConfig,
  type OrgSectionName,
  type OrgSections,
  type StoredOrgConfig,
} from './loader';
import { getDeclaredPackConfig } from './pack';
import { ORG_CONFIG_SCHEMA_VERSION, type BrandingSections, type LlmSection, type OrgConfig, type StoredAuthSections } from './schema';
import type { SemanticYaml } from './schema';

// Server-only: each org's current config, cached per process and org. A save
// anywhere NOTIFYs every process (see ./store.ts), which drops every org's
// entry, so the next read picks up the new version without a restart.

export type OrgConfigSource = 'db' | 'empty';

interface CachedOrgConfig {
  /** The stored version, or why it doesn't validate; the empty config with nothing saved. */
  config: OrgConfig | OrgConfigError;
  /** The stored version section by section (see readStoredOrgConfig); undefined = nothing saved. */
  stored: StoredOrgConfig | undefined;
  source: OrgConfigSource;
  version: number | null;
  loadedAt: number;
}

interface OrgConfigCacheEntry {
  entry: CachedOrgConfig | null;
  inflight: Promise<CachedOrgConfig> | null;
}

interface OrgConfigCacheState {
  /** By org id. */
  orgs: Map<string, OrgConfigCacheEntry>;
  /** Bumped on every invalidation; a load started under an older generation isn't cached. */
  generation: number;
  subscribed: boolean;
}

declare global {
  var _orgConfigCache: OrgConfigCacheState | undefined;
}

// Safety net for a NOTIFY lost while the listen connection was down.
const MAX_AGE_MS = 5 * 60_000;

function state(): OrgConfigCacheState {
  globalThis._orgConfigCache ??= { orgs: new Map(), generation: 0, subscribed: false };
  return globalThis._orgConfigCache;
}

/** Drops every org's entry: the NOTIFY doesn't say whose config was saved. */
export function invalidateOrgConfigCache(): void {
  const s = state();
  s.orgs.clear();
  s.generation++;
}

// What was already logged, so a reload every MAX_AGE_MS doesn't repeat it.
const warned = new Set<string>();

function warnOnce(key: string, message: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(message);
}

// A validation failure is cached with the row it came from, until the next save
// or MAX_AGE_MS; anything else (a database error) rejects the load.
async function load(orgId: string): Promise<CachedOrgConfig> {
  // Imported lazily so this module (and its tests) don't open a pool at import.
  const { getLatestOrgConfigVersion } = await import('./store');
  const row = await getLatestOrgConfigVersion(orgId);
  if (!row) return { config: parseOrgConfigFiles({}), stored: undefined, source: 'empty', version: null, loadedAt: Date.now() };
  if (row.schemaVersion > ORG_CONFIG_SCHEMA_VERSION) {
    warnOnce(
      `schema:${row.version}`,
      `[org-config] version ${row.version} was saved by a newer build (schema ${row.schemaVersion}, this build reads ${ORG_CONFIG_SCHEMA_VERSION}); reading only what this build knows`,
    );
  }
  const stored = readStoredOrgConfig(row, {
    // Names the key, never its value.
    onUnknownKey: (file, path) =>
      warnOnce(`${row.version}:${file}:${path}`, `[org-config] version ${row.version}: ignoring ${file} ${path}, unknown to this build`),
    onTurnedOff: (file, path, reason) =>
      warnOnce(`${orgId}:${row.version}:${file}:${path}:off`, `[org-config] version ${row.version}: ${file} ${path} ${reason}`),
    onCredentialsRemoved: (file, path) =>
      warnOnce(
        `${orgId}:${row.version}:${file}:${path}:credentials`,
        `[org-config] version ${row.version}: ${file} ${path} holds a user name or password, read without it; save it without one and keep the credential in an org secret`,
      ),
  });
  return { config: stored.config, stored, source: 'db', version: row.version, loadedAt: Date.now() };
}

async function current(orgId: string): Promise<CachedOrgConfig> {
  const s = state();
  if (!s.subscribed) {
    // Flag only once subscribed, so a subscribe that throws is retried.
    subscribeToOrgConfigChanges(() => invalidateOrgConfigCache());
    s.subscribed = true;
  }
  let c = s.orgs.get(orgId);
  if (!c) {
    c = { entry: null, inflight: null };
    s.orgs.set(orgId, c);
  }
  if (c.entry && Date.now() - c.entry.loadedAt < MAX_AGE_MS) return c.entry;
  if (c.inflight) return c.inflight;

  const generation = s.generation;
  const cell = c;
  const promise = load(orgId).then(
    (entry) => {
      if (s.generation === generation) {
        cell.entry = entry;
        cell.inflight = null;
      }
      return entry;
    },
    (err) => {
      if (s.generation === generation) cell.inflight = null;
      throw err;
    },
  );
  cell.inflight = promise;
  return promise;
}

/**
 * The validated config of the current (highest) version. With no saved
 * version, the empty config (all defaults). Throws OrgConfigError if any
 * section of the stored version is invalid under this build; keys it doesn't
 * know (saved by a newer build) are ignored, not errors.
 */
export async function getOrgConfig(orgId: string): Promise<OrgConfig> {
  const { config } = await current(orgId);
  if (config instanceof OrgConfigError) throw config;
  return config;
}

/**
 * The stored `llm` section (undefined = none saved), valid even when the rest of
 * the stored version isn't. Throws OrgConfigError if the section itself is invalid.
 */
export async function getOrgLlmSection(orgId: string): Promise<LlmSection | undefined> {
  return getOrgSection(orgId, 'llm');
}

/**
 * One section of the stored config: an org.yaml top-level section, 'semantic'
 * or 'knowledge'. Undefined when nothing is saved (or the section is optional
 * and unset). Valid even when other sections aren't; throws OrgConfigError if
 * this one is invalid, and rejects on a DB error. Rules that tie sections
 * together (sign-in needs allowed domains) are checked by getOrgAuthSections
 * and the whole config, not here.
 */
export async function getOrgSection<K extends OrgSectionName>(orgId: string, name: K): Promise<OrgSections[K] | undefined> {
  const { stored } = await current(orgId);
  const section = stored?.sections[name] as OrgSections[K] | OrgConfigError | undefined;
  if (section instanceof OrgConfigError) throw section;
  return section;
}

/**
 * The stored sign-in sections (`org`, `auth`), or undefined when nothing is
 * saved. Valid even when the rest of the stored version isn't; throws
 * OrgConfigError if they themselves are invalid, and rejects on a DB error.
 */
export async function getOrgAuthSections(orgId: string): Promise<StoredAuthSections | undefined> {
  const auth = (await current(orgId)).stored?.auth;
  if (auth instanceof OrgConfigError) throw auth;
  return auth;
}

/**
 * The stored branding sections, or undefined when nothing is saved. Valid even
 * when the rest of the stored version isn't; throws OrgConfigError if they
 * themselves are invalid, and rejects on a DB error.
 */
export async function getOrgBrandingSections(orgId: string): Promise<BrandingSections | undefined> {
  const branding = (await current(orgId)).stored?.branding;
  if (branding instanceof OrgConfigError) throw branding;
  return branding;
}

/** Where getOrgConfig() came from: a saved version ('db') or the defaults ('empty'). */
export async function getOrgConfigSource(orgId: string): Promise<OrgConfigSource> {
  return (await current(orgId)).source;
}

/** The version number getOrgConfig() came from; null with no saved version. */
export async function getOrgConfigVersion(orgId: string): Promise<number | null> {
  return (await current(orgId)).version;
}

/**
 * The saved config, or `undefined` when no version is saved. For code that
 * falls back to env and built-in values until an org config is saved (the
 * catalog scope, the agent prompts). Config and source come from one cache
 * read, so a save between two calls can't pair one with the other.
 */
export async function getStoredOrgConfig(orgId: string): Promise<OrgConfig | undefined> {
  const { config, source } = await current(orgId);
  if (source !== 'db') return undefined;
  if (config instanceof OrgConfigError) throw config;
  return config;
}

/**
 * The config the agent prompts render from: the saved config, else the pack
 * the deployment declares (ORG_CONFIG_PACK, read from the packs directory in memory), else
 * `undefined`. The pack covers the window before bootstrap seeds it and any
 * install that never seeds (local dev, evals on a fresh database).
 *
 * The pack, and the env the prompts read through `undefined` (dbtRepo), are
 * the deployment org's (src/lib/orgs/platform.ts): another org renders from
 * its saved config, else the empty one.
 */
export async function getPromptConfig(orgId: string): Promise<OrgConfig | undefined> {
  if (!usesDeploymentSettings(orgId)) return getOrgConfig(orgId);
  return (await getStoredOrgConfig(orgId)) ?? getDeclaredPackConfig();
}

/**
 * The semantic layer getPromptConfig() renders from, read on its own so another
 * section that doesn't validate can't stop the dashboard checks: the saved
 * semantic.yaml, else the declared pack's (the deployment's own org only),
 * else `undefined`. Throws OrgConfigError if the saved semantic.yaml itself
 * is invalid.
 */
export async function getPromptSemantic(orgId: string): Promise<SemanticYaml | undefined> {
  const { stored } = await current(orgId);
  if (!stored) return usesDeploymentSettings(orgId) ? getDeclaredPackConfig()?.semantic : undefined;
  const semantic = stored.sections.semantic;
  if (semantic instanceof OrgConfigError) throw semantic;
  return semantic;
}
