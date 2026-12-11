import type { AuthSections, OrgConfig, StoredAuthSections } from '@/lib/org-config/schema';
import { TENANT_HOST_POLICY, type HostPolicy } from '@/lib/net/host-policy';
import { configLoginProviders, envLoginProviders, isOrgSecretError, type LoginProvider } from './providers';
import { normalizeEmail } from './validation';

// Who may sign in, and how: the one place that decides between org config and
// the env fallback. src/auth.ts, the login page and every domain check read
// getAuthSettings(), so they can't disagree.

type Env = Record<string, string | undefined>;


export interface AuthSettings {
  /**
   * 'env' = no org config is stored: the domains and company name of the pack
   * ORG_CONFIG_PACK declares and the AUTH_* env.
   * 'first-run' = nothing stored and no ORG_CONFIG_PACK: a new install, which
   * admits only its owner (allowedEmails).
   */
  source: 'org-config' | 'env' | 'first-run';
  /** Bare domains, lower-case. Empty = nobody may sign in, but for allowedEmails. */
  allowedEmailDomains: string[];
  /**
   * Addresses admitted whatever their domain, normalised. Only a first-run
   * install has any: its active owners, or BOOTSTRAP_ADMIN_EMAIL while it has
   * none. They sign in with the AUTH_* env methods; while there is no owner,
   * also with the setup link (src/lib/auth/setup.ts).
   */
  allowedEmails: string[];
  /** Company name for the login copy; undefined = generic wording. */
  displayName?: string;
  providers: LoginProvider[];
  /** Configured sign-in methods that were left out, and why. Never secret values. */
  warnings: string[];
}

/** What sign-in falls back to while no org config is stored. */
export interface EnvFallback {
  /** The sign-in sections of the pack ORG_CONFIG_PACK declares (getDeclaredPackConfig). */
  pack?: AuthSections;
  /**
   * Set on a first-run install (nothing stored, no ORG_CONFIG_PACK at all): the
   * emails of its active owners (getFirstRunOwners).
   */
  firstRunOwners?: readonly string[];
  /**
   * Set for an org other than the deployment's: the pack and the AUTH_* env
   * are the deployment org's (src/lib/orgs/platform.ts), so with nothing
   * stored it admits nobody, and a stored config that lists no providers gets
   * none (not the AUTH_* ones).
   */
  orgOnly?: true;
}

/** The email domains a stored org config admits. Empty = nobody. */
export function configAllowedEmailDomains(cfg: OrgConfig): string[] {
  return [...cfg.org.org.allowedEmailDomains];
}

/**
 * Sign-in before anything is stored, deploy-controlled: the declared pack's
 * domains and company name with the AUTH_* env providers. That is how a pack
 * install signs in until the pack is seeded. With no pack nobody
 * is admitted: no domain is allowed by default.
 */
function envAuthSettings(env: Env, { pack, firstRunOwners, orgOnly }: EnvFallback): AuthSettings {
  if (orgOnly) {
    return {
      source: 'env',
      allowedEmailDomains: [],
      allowedEmails: [],
      providers: [],
      warnings: ['sign-in disabled: this organization has no org config stored'],
    };
  }
  if (firstRunOwners) return firstRunAuthSettings(env, firstRunOwners);
  if (!pack) {
    // getDeclaredPackConfig only reads pack names; anything else (a path, or
    // a mistyped name such as "Acme") signs in once bootstrap has seeded it.
    const spec = env.ORG_CONFIG_PACK?.trim();
    return {
      source: 'env',
      allowedEmailDomains: [],
      allowedEmails: [],
      providers: [],
      warnings: [
        spec
          ? `sign-in disabled: no org config is stored and ORG_CONFIG_PACK="${spec}" is not a pack name under the packs directory and has not been seeded yet`
          : 'sign-in disabled: no org config is stored and ORG_CONFIG_PACK names no pack',
      ],
    };
  }
  return {
    source: 'env',
    allowedEmailDomains: [...pack.org.allowedEmailDomains],
    allowedEmails: [],
    displayName: pack.org.displayName,
    providers: envLoginProviders(env),
    warnings: [],
  };
}

/**
 * A new install: no domain until an admin saves Company & sign-in. Its owner
 * signs in by address. Before there is one, BOOTSTRAP_ADMIN_EMAIL may (it
 * becomes owner on sign-in, src/lib/roles/bootstrap.ts), and so may whoever
 * holds the setup link printed at start: nobody else, so an exposed install
 * isn't handed to whoever arrives first. The exception is dev login (outside
 * production, or AUTH_DEV_LOGIN=true): it asks for no proof, so with it on
 * anyone can sign in as BOOTSTRAP_ADMIN_EMAIL without the link, as they could
 * as any owner later.
 */
function firstRunAuthSettings(env: Env, owners: readonly string[]): AuthSettings {
  const bootstrapEmail = env.BOOTSTRAP_ADMIN_EMAIL?.trim();
  const allowedEmails = owners.length > 0 ? owners.map(normalizeEmail) : bootstrapEmail ? [normalizeEmail(bootstrapEmail)] : [];
  const providers = envLoginProviders(env);
  if (owners.length === 0) providers.push({ type: 'setup' });
  return { source: 'first-run', allowedEmailDomains: [], allowedEmails, providers, warnings: [] };
}

/**
 * Another org's stored config that lists no providers: none of the deployment's
 * AUTH_* ones, but outside production the dev login configLoginProviders always
 * adds, so a local install can't lock itself out.
 */
async function orgOnlyNoProviders(
  env: Env,
  resolveSecret: (ref: string) => Promise<string>,
  isEmailConfigured?: () => Promise<boolean>,
) {
  const { providers, warnings } = await configLoginProviders([], env, resolveSecret, isEmailConfigured);
  if (providers.length > 0) return { providers, warnings };
  return { providers, warnings: ['auth.providers is empty, and this organization does not use the deployment\'s AUTH_* sign-in methods'] };
}

/**
 * Sign-in settings for `cfg`, the stored config's sign-in sections (undefined
 * when none is stored). Only an empty store gets the env fallback, `fallback`. A stored config's domain
 * list is authoritative, so one without org.allowedEmailDomains admits nobody;
 * PUT /api/admin/org-config refuses to save such a config unless the admin
 * overrides. Its providers are too, falling back to the deployment's AUTH_*
 * env when it lists none (the schema requires domains whenever it lists any),
 * but only for the deployment's own org: with `fallback.orgOnly` it gets none.
 * The env fallback is skipped when allProvidersLeftOut (it listed some and the
 * read left them all out): it gets none of the AUTH_* ones then either.
 * `isEmailConfigured` gates email-link sign-in (configLoginProviders), and
 * `hostPolicy` (the org's) the hosts its oidc methods may reach.
 */
export async function resolveAuthSettings(
  cfg: StoredAuthSections | undefined,
  env: Env,
  resolveSecret: (ref: string) => Promise<string>,
  isEmailConfigured?: () => Promise<boolean>,
  fallback: EnvFallback = {},
  hostPolicy: HostPolicy = TENANT_HOST_POLICY,
): Promise<AuthSettings> {
  if (!cfg) return envAuthSettings(env, fallback);

  const domains = [...cfg.org.allowedEmailDomains];
  const displayName = cfg.org.displayName;
  if (domains.length === 0) {
    // Every method would reject every email; showing their buttons would only
    // produce failed sign-ins.
    return {
      source: 'org-config',
      allowedEmailDomains: [],
      allowedEmails: [],
      displayName,
      providers: [],
      warnings: ['sign-in disabled: the stored org config sets no org.allowedEmailDomains'],
    };
  }

  const specs = cfg.auth.providers;
  const { providers, warnings } = specs.length > 0 || cfg.allProvidersLeftOut
    ? await configLoginProviders(specs, env, resolveSecret, isEmailConfigured, hostPolicy)
    : fallback.orgOnly
      ? await orgOnlyNoProviders(env, resolveSecret, isEmailConfigured)
      : { providers: envLoginProviders(env), warnings: [] };
  return { source: 'org-config', allowedEmailDomains: domains, allowedEmails: [], displayName, providers, warnings };
}

// Secrets can change without a new config version (Settings → Admin → Secrets), so a
// resolved list is reused for at most this long even when the config is unchanged.
const SECRET_TTL_MS = 60_000;
// When a secret failed to resolve for a reason other than the secret itself
// (e.g. the DB was unreachable), the provider is back as soon as it recovers.
const RETRY_TTL_MS = 5_000;
// A lasting problem is logged again at this interval rather than once per
// process, so an outage stays visible without flooding the log.
const LOG_REPEAT_MS = 10 * 60_000;

interface AuthSettingsCache {
  cfg: StoredAuthSections | undefined;
  at: number;
  ttlMs: number;
  promise: Promise<AuthSettings>;
}

declare global {
  /** By org id. */
  var _authSettingsCache: Map<string, AuthSettingsCache> | undefined;
  /** By org id: the last settings resolved from its org config; served while it can't be loaded. */
  var _authSettingsLastGood: Map<string, AuthSettings> | undefined;
  /** Message → when it was last logged. */
  var _authSettingsLogged: Map<string, number> | undefined;
  var _authSettingsOwnersSubscribed: boolean | undefined;
}

function logThrottled(log: (...args: unknown[]) => void, message: string, ...rest: unknown[]): void {
  globalThis._authSettingsLogged ??= new Map();
  const last = globalThis._authSettingsLogged.get(message);
  if (last !== undefined && Date.now() - last < LOG_REPEAT_MS) return;
  globalThis._authSettingsLogged.set(message, Date.now());
  log(message, ...rest);
}

/**
 * A first-run install admits its owners, so its settings follow role changes
 * on every replica (the NOTIFY src/lib/roles/* send), not only config saves.
 */
async function subscribeToOwnerChanges(): Promise<void> {
  if (globalThis._authSettingsOwnersSubscribed) return;
  const { subscribeToProfileAccessChanges } = await import('@/lib/db/pg-notify');
  // Re-checked after the import, so concurrent callers subscribe once; flagged
  // only once subscribed, so a subscribe that throws is retried.
  if (globalThis._authSettingsOwnersSubscribed) return;
  subscribeToProfileAccessChanges(() => invalidateAuthSettingsCache());
  globalThis._authSettingsOwnersSubscribed = true;
}

/** Drops every org's cached settings; the next getAuthSettings() re-resolves. */
export function invalidateAuthSettingsCache(): void {
  globalThis._authSettingsCache?.clear();
}

/**
 * The fallback for `cfg`, the stored sign-in sections. Another org never
 * gets the deployment's pack or env providers, stored config or not; the
 * deployment's org gets them only while nothing is stored (the env providers
 * also where a stored config lists none, in resolveAuthSettings).
 */
async function envFallback(cfg: StoredAuthSections | undefined, orgId: string): Promise<EnvFallback> {
  const { usesDeploymentSettings } = await import('@/lib/orgs/platform');
  if (!usesDeploymentSettings(orgId)) return { orgOnly: true };
  if (cfg) return {};
  if (process.env.ORG_CONFIG_PACK?.trim()) {
    const { getDeclaredPackConfig } = await import('@/lib/org-config/pack');
    return { pack: getDeclaredPackConfig()?.org };
  }
  // Before reading the owners, so a change while they are read still invalidates.
  await subscribeToOwnerChanges();
  const { getFirstRunOwners } = await import('./setup');
  return { firstRunOwners: await getFirstRunOwners() };
}

async function loadAuthSettings(orgId: string): Promise<AuthSettings> {
  // Imported lazily so this module doesn't pull in the DB/LISTEN client.
  // Only the sign-in sections: another section failing validation under this
  // build (a newer schema's row, in a shared preview database) mustn't matter.
  const [{ getOrgAuthSections }, { hostPolicyForOrg }] = await Promise.all([import('@/lib/org-config/current'), import('@/lib/orgs/platform')]);
  const cfg = await getOrgAuthSections(orgId);

  const cache = (globalThis._authSettingsCache ??= new Map());
  const lastGood = (globalThis._authSettingsLastGood ??= new Map());
  const cached = cache.get(orgId);
  if (cached && cached.cfg === cfg && Date.now() - cached.at < cached.ttlMs) return cached.promise;

  let retrySoon = false;
  const promise = envFallback(cfg, orgId).then((fallback) => resolveAuthSettings(cfg, process.env, async (ref) => {
    const { resolveSecretRef } = await import('@/lib/org-config/secrets');
    try {
      return await resolveSecretRef(ref, orgId);
    } catch (err) {
      if (!isOrgSecretError(err)) retrySoon = true;
      throw err;
    }
  }, async () => {
    // A sender set up or removed shows within SECRET_TTL_MS, like a secret change.
    const { getEmailStatus } = await import('@/lib/email/settings');
    return (await getEmailStatus(orgId)).configured;
  }, fallback, hostPolicyForOrg(orgId))).then((settings) => {
    if (retrySoon) entry.ttlMs = RETRY_TTL_MS;
    for (const warning of settings.warnings) logThrottled(console.warn, `[auth] ${warning}`);
    // Only the current entry's: a slow resolution of an older config must not
    // replace a newer save's settings as the ones served during an outage.
    if (cache.get(orgId) === entry) lastGood.set(orgId, settings);
    return settings;
  });
  const entry: AuthSettingsCache = { cfg, at: Date.now(), ttlMs: SECRET_TTL_MS, promise };
  cache.set(orgId, entry);
  promise.catch(() => {
    if (cache.get(orgId) === entry) cache.delete(orgId);
  });
  return promise;
}

/**
 * Server-only: the sign-in settings of the current org config. Follows config
 * saves at once (getOrgConfig() hands out a new object after a NOTIFY) and
 * secret changes within SECRET_TTL_MS, without a restart.
 *
 * When the stored sign-in policy can't be read (a DB outage, or `org`/`auth`
 * sections that don't validate) it serves the last settings this process
 * resolved. With none, it throws rather than guess: the env fallback is the
 * declared pack's domains, and only an empty store may use it. Throwing
 * fails the request without clearing anyone's session, as a deny-all list
 * would.
 */
export async function getAuthSettings(orgId: string): Promise<AuthSettings> {
  try {
    return await loadAuthSettings(orgId);
  } catch (err) {
    const lastGood = globalThis._authSettingsLastGood?.get(orgId);
    logThrottled(
      console.error,
      `[auth] could not load the org config; ${lastGood ? 'serving the last good sign-in settings' : 'sign-in unavailable until it loads'}`,
      err,
    );
    if (lastGood) return lastGood;
    throw new Error('Sign-in settings unavailable: the stored org config could not be loaded', { cause: err });
  }
}

/**
 * Server-only: the email domains that may sign in, be invited, or see org-wide
 * listings. Sign-in checks pass SIGN_IN_ORG_ID; a signed-in request passes its own org.
 */
export async function getAllowedEmailDomains(orgId: string): Promise<string[]> {
  return (await getAuthSettings(orgId)).allowedEmailDomains;
}
