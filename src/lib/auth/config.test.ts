import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import type { AuthSections } from '@/lib/org-config/schema';

/**
 * Sign-in settings: org config when it configures sign-in, the declared pack's
 * domains and the env otherwise; and getAuthSettings() following config and secret changes
 * without a restart. The org config store and the secrets store are mocked.
 */

let stored: AuthSections | null = null;
// Set to make the org config load fail (invalid stored version, DB outage).
let loadError: Error | null = null;
const secretValues = new Map<string, string>();
const resolveSecretRef = vi.fn(async (ref: string) => {
  const value = secretValues.get(ref);
  if (!value) {
    const err = new Error(`Secret reference "${ref}": no org secret named "${ref.slice(7)}"`);
    err.name = 'OrgSecretError';
    throw err;
  }
  return value;
});

vi.mock('@/lib/org-config/current', () => ({
  getOrgAuthSections: async () => {
    if (loadError) throw loadError;
    return stored ?? undefined;
  },
}));
vi.mock('@/lib/org-config/secrets', () => ({ resolveSecretRef: (ref: string) => resolveSecretRef(ref) }));
let emailConfigured = false;
vi.mock('@/lib/email/settings', () => ({ getEmailStatus: async () => ({ configured: emailConfigured }) }));
// A first-run install's active owners, and the role-change NOTIFY that refreshes them.
let owners: string[] = [];
const getFirstRunOwners = vi.fn(async () => owners);
vi.mock('./setup', () => ({ getFirstRunOwners: () => getFirstRunOwners() }));
let notifyRoleChange: () => void = () => {};
const subscribeToRoleChanges = vi.hoisted(() =>
  vi.fn((cb: () => void) => {
    notifyRoleChange = cb;
    return () => {};
  }),
);
vi.mock('@/lib/db/pg-notify', () => ({ subscribeToProfileAccessChanges: subscribeToRoleChanges }));

const { getAllowedEmailDomains, getAuthSettings, invalidateAuthSettingsCache, resolveAuthSettings } = await import('./config');
const { SIGN_IN_ORG_ID } = await import('./sign-in-org');
const { getDeclaredPackConfig } = await import('@/lib/org-config/pack');

// The neutral Example Co fixture pack, named as ORG_CONFIG_PACK=example under it.
const FIXTURE_PACKS_DIR = 'src/lib/org-config/__fixtures__/packs';

const cfg = (orgYaml: string): AuthSections => parseOrgConfigFiles({ orgYaml }).org;
const noSecrets = async (): Promise<string> => {
  throw new Error('no secret expected');
};
const types = (s: { providers: { type: string }[] }) => s.providers.map((p) => p.type);

const ACME_GOOGLE = `
org:
  displayName: Acme
  allowedEmailDomains: [acme.com, Acme.co.uk]
auth:
  providers:
    - type: google
      clientId: g-id
      clientSecretRef: secret:GOOGLE_SECRET
`;

describe('resolveAuthSettings', () => {
  it("falls back to the declared pack's domain and copy, with env providers, when nothing is stored", async () => {
    vi.stubEnv('QN_PACKS_DIR', FIXTURE_PACKS_DIR);
    const pack = getDeclaredPackConfig('example')!.org;
    vi.unstubAllEnvs();
    const s = await resolveAuthSettings(undefined, { NODE_ENV: 'production', AUTH_TRUSTED_HEADER: 'X-Auth-Request-Email' }, noSecrets, undefined, { pack });
    expect(s).toEqual({
      source: 'env',
      allowedEmailDomains: ['example.com'],
      allowedEmails: [],
      displayName: 'Example Co',
      providers: [{ type: 'trusted-header', emailHeader: 'X-Auth-Request-Email' }],
      warnings: [],
    });
  });

  it('on a first-run install with no owner, offers the setup link and admits no domain', async () => {
    const s = await resolveAuthSettings(undefined, { NODE_ENV: 'production' }, noSecrets, undefined, { firstRunOwners: [] });
    expect(s).toEqual({ source: 'first-run', allowedEmailDomains: [], allowedEmails: [], providers: [{ type: 'setup' }], warnings: [] });
  });

  it('on a first-run install with no owner, admits BOOTSTRAP_ADMIN_EMAIL through the env methods', async () => {
    const env = { NODE_ENV: 'production', AUTH_TRUSTED_HEADER: 'X-Email', BOOTSTRAP_ADMIN_EMAIL: ' Boss@Gmail.com ' };
    const s = await resolveAuthSettings(undefined, env, noSecrets, undefined, { firstRunOwners: [] });
    expect(s.allowedEmails).toEqual(['boss@gmail.com']);
    expect(types(s)).toEqual(['trusted-header', 'setup']);
  });

  it('once a first-run install has an owner, admits only its owners and ends the setup link', async () => {
    const env = { NODE_ENV: 'production', AUTH_TRUSTED_HEADER: 'X-Email', BOOTSTRAP_ADMIN_EMAIL: 'boss@gmail.com' };
    const s = await resolveAuthSettings(undefined, env, noSecrets, undefined, { firstRunOwners: ['Owner@Acme.com'] });
    expect(s).toMatchObject({ source: 'first-run', allowedEmailDomains: [], allowedEmails: ['owner@acme.com'] });
    expect(types(s)).toEqual(['trusted-header']);
  });

  it('admits nobody, with neutral copy, when nothing is stored and the pack is not readable yet', async () => {
    const s = await resolveAuthSettings(undefined, { NODE_ENV: 'development', AUTH_TRUSTED_HEADER: 'X-Auth-Request-Email' }, noSecrets);
    expect(s).toEqual({
      source: 'env',
      allowedEmailDomains: [],
      allowedEmails: [],
      providers: [],
      warnings: ['sign-in disabled: no org config is stored and ORG_CONFIG_PACK names no pack'],
    });
  });

  it('says a declared path pack is not seeded yet, rather than that no pack is named', async () => {
    const s = await resolveAuthSettings(undefined, { NODE_ENV: 'production', ORG_CONFIG_PACK: ' /srv/packs/acme ' }, noSecrets);
    expect(s.allowedEmailDomains).toEqual([]);
    expect(s.warnings).toEqual([
      'sign-in disabled: no org config is stored and ORG_CONFIG_PACK="/srv/packs/acme" is not a pack name under the packs directory and has not been seeded yet',
    ]);
  });

  it('does not call a mistyped pack name a path', async () => {
    const s = await resolveAuthSettings(undefined, { NODE_ENV: 'production', ORG_CONFIG_PACK: 'Acme' }, noSecrets);
    expect(s.warnings).toEqual([
      'sign-in disabled: no org config is stored and ORG_CONFIG_PACK="Acme" is not a pack name under the packs directory and has not been seeded yet',
    ]);
  });

  it('admits nobody when a stored config sets no domains: the env fallback is only for an empty store', async () => {
    const s = await resolveAuthSettings(cfg('org: { displayName: Acme }'), { NODE_ENV: 'production', AUTH_DEV_LOGIN: 'true' }, noSecrets);
    expect(s).toEqual({
      source: 'org-config',
      allowedEmailDomains: [],
      allowedEmails: [],
      displayName: 'Acme',
      providers: [],
      warnings: ['sign-in disabled: the stored org config sets no org.allowedEmailDomains'],
    });
  });

  it('reads domains, copy and providers from config, secrets resolved', async () => {
    const s = await resolveAuthSettings(cfg(ACME_GOOGLE), { NODE_ENV: 'production', AUTH_GOOGLE_ID: 'env-id', AUTH_GOOGLE_SECRET: 'env-secret' }, async () => 'resolved');
    expect(s).toEqual({
      source: 'org-config',
      allowedEmailDomains: ['acme.com', 'acme.co.uk'],
      allowedEmails: [],
      displayName: 'Acme',
      providers: [{ type: 'google', clientId: 'g-id', clientSecret: 'resolved' }],
      warnings: [],
    });
  });

  it('uses the deployment\'s env providers when config sets only domains', async () => {
    const s = await resolveAuthSettings(cfg('org: { allowedEmailDomains: [acme.com] }'), { NODE_ENV: 'production', AUTH_TRUSTED_HEADER: 'X-Email' }, noSecrets);
    expect(s.source).toBe('org-config');
    expect(s.allowedEmailDomains).toEqual(['acme.com']);
    expect(s.displayName).toBeUndefined();
    expect(types(s)).toEqual(['trusted-header']);
  });

  describe('for an org other than the deployment\'s (orgOnly)', () => {
    const ENV = {
      NODE_ENV: 'production',
      AUTH_TRUSTED_HEADER: 'X-Email',
      AUTH_GOOGLE_ID: 'env-id',
      AUTH_GOOGLE_SECRET: 'env-secret',
      AUTH_MICROSOFT_ENTRA_ID_ID: 'entra-id',
      AUTH_MICROSOFT_ENTRA_ID_SECRET: 'entra-secret',
      AUTH_MICROSOFT_ENTRA_ID_ISSUER: 'https://login.microsoftonline.com/0f1e2d3c-aaaa-bbbb-cccc-123456789abc/v2.0',
    };

    it('keeps saved domains but gets none of the deployment\'s env providers when config lists no providers', async () => {
      const s = await resolveAuthSettings(cfg('org: { allowedEmailDomains: [acme.com] }'), ENV, noSecrets, undefined, { orgOnly: true });
      expect(s.source).toBe('org-config');
      expect(s.allowedEmailDomains).toEqual(['acme.com']);
      expect(s.providers).toEqual([]);
      expect(s.warnings).toHaveLength(1);
      // The same config on the deployment's own org still inherits them.
      expect(types(await resolveAuthSettings(cfg('org: { allowedEmailDomains: [acme.com] }'), ENV, noSecrets, undefined, {}))).toEqual(
        expect.arrayContaining(['trusted-header', 'google']),
      );
    });

    it('keeps only dev login outside production when config lists no providers', async () => {
      const s = await resolveAuthSettings(cfg('org: { allowedEmailDomains: [acme.com] }'), { ...ENV, NODE_ENV: 'development', AUTH_DEV_LOGIN: undefined }, noSecrets, undefined, { orgOnly: true });
      expect(s.allowedEmailDomains).toEqual(['acme.com']);
      expect(s.providers).toEqual([{ type: 'dev' }]);
    });

    it('still offers the providers its own config lists', async () => {
      const s = await resolveAuthSettings(cfg(ACME_GOOGLE), ENV, async () => 'resolved', undefined, { orgOnly: true });
      expect(s.providers).toEqual([{ type: 'google', clientId: 'g-id', clientSecret: 'resolved' }]);
      expect(s.warnings).toEqual([]);
    });

    it('admits nobody with nothing stored', async () => {
      const s = await resolveAuthSettings(undefined, ENV, noSecrets, undefined, { orgOnly: true });
      expect(s).toMatchObject({ source: 'env', allowedEmailDomains: [], allowedEmails: [], providers: [] });
    });
  });

});

describe('getAuthSettings', () => {
  let now = 1_000_000;

  beforeEach(() => {
    stored = null;
    loadError = null;
    globalThis._authSettingsLastGood = undefined;
    globalThis._authSettingsLogged = undefined;
    secretValues.clear();
    resolveSecretRef.mockClear();
    invalidateAuthSettingsCache();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AUTH_TRUSTED_HEADER', '');
    vi.stubEnv('AUTH_DEV_LOGIN', '');
    vi.stubEnv('QN_PACKS_DIR', FIXTURE_PACKS_DIR);
    vi.stubEnv('ORG_CONFIG_PACK', 'example');
    vi.stubEnv('BOOTSTRAP_ADMIN_EMAIL', '');
    vi.stubEnv('AUTH_URL', '');
    vi.stubEnv('NEXTAUTH_URL', '');
    owners = [];
    getFirstRunOwners.mockClear();
    // Each test starts unsubscribed, so the subscription it relies on is its own.
    globalThis._authSettingsOwnersSubscribed = undefined;
    subscribeToRoleChanges.mockClear();
    notifyRoleChange = () => {};
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("uses the declared pack's domain with no stored config", async () => {
    expect(await getAllowedEmailDomains(SIGN_IN_ORG_ID)).toEqual(['example.com']);
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).source).toBe('env');
  });

  it("gives another org with saved domains and no providers none of the deployment's env providers", async () => {
    vi.stubEnv('AUTH_TRUSTED_HEADER', 'X-Auth-Request-Email');
    vi.stubEnv('AUTH_GOOGLE_ID', 'env-id');
    vi.stubEnv('AUTH_GOOGLE_SECRET', 'env-secret');
    stored = cfg('org: { allowedEmailDomains: [acme.com] }');
    const other = '00000000-0000-0000-0000-0000000000b2';
    const s = await getAuthSettings(other);
    expect(s.source).toBe('org-config');
    expect(s.allowedEmailDomains).toEqual(['acme.com']);
    expect(s.providers).toEqual([]);
    // The deployment's own org, with the same stored config, inherits them.
    expect(types(await getAuthSettings(SIGN_IN_ORG_ID))).toEqual(expect.arrayContaining(['trusted-header', 'google']));
  });

  it("gives another org neither the declared pack's domains nor the env providers, nor a first run", async () => {
    vi.stubEnv('AUTH_TRUSTED_HEADER', 'X-Auth-Request-Email');
    vi.stubEnv('BOOTSTRAP_ADMIN_EMAIL', 'boss@acme.com');
    const other = '00000000-0000-0000-0000-0000000000b2';
    expect(await getAuthSettings(other)).toEqual({
      source: 'env',
      allowedEmailDomains: [],
      allowedEmails: [],
      providers: [],
      warnings: ['sign-in disabled: this organization has no org config stored'],
    });
    expect(getFirstRunOwners).not.toHaveBeenCalled();
    // The sign-in org keeps the pack fallback.
    expect(await getAllowedEmailDomains(SIGN_IN_ORG_ID)).toEqual(['example.com']);
  });

  it('allows no domain with no stored config and no declared pack', async () => {
    vi.stubEnv('ORG_CONFIG_PACK', '');
    expect(await getAllowedEmailDomains(SIGN_IN_ORG_ID)).toEqual([]);
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).displayName).toBeUndefined();
  });

  it('reads a first-run install\'s owners only without a stored config or a pack', async () => {
    await getAuthSettings(SIGN_IN_ORG_ID);
    expect(getFirstRunOwners).not.toHaveBeenCalled();
    vi.stubEnv('ORG_CONFIG_PACK', '');
    stored = cfg('org: { allowedEmailDomains: [acme.com] }');
    invalidateAuthSettingsCache();
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).source).toBe('org-config');
    expect(getFirstRunOwners).not.toHaveBeenCalled();
  });

  it('follows a first-run install\'s owners when a role change is announced', async () => {
    vi.stubEnv('ORG_CONFIG_PACK', '');
    expect(await getAuthSettings(SIGN_IN_ORG_ID)).toMatchObject({ source: 'first-run', allowedEmails: [] });
    owners = ['owner@acme.com'];
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).allowedEmails).toEqual([]);
    notifyRoleChange();
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).allowedEmails).toEqual(['owner@acme.com']);
  });

  it('still follows role changes after its first subscribe throws', async () => {
    vi.stubEnv('ORG_CONFIG_PACK', '');
    subscribeToRoleChanges.mockImplementationOnce(() => {
      throw new Error('subscribe failed');
    });
    await expect(getAuthSettings(SIGN_IN_ORG_ID)).rejects.toThrow('Sign-in settings unavailable');

    invalidateAuthSettingsCache();
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).allowedEmails).toEqual([]);
    owners = ['owner@acme.com'];
    notifyRoleChange();
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).allowedEmails).toEqual(['owner@acme.com']);
  });

  it('offers email-link only while an email sender is configured, warning once meanwhile', async () => {
    vi.stubEnv('AUTH_URL', 'https://insights.acme.com');
    stored = cfg('org: { allowedEmailDomains: [acme.com] }\nauth: { providers: [{ type: email-link }] }');
    emailConfigured = false;
    expect(types(await getAuthSettings(SIGN_IN_ORG_ID))).toEqual([]);
    now += 61_000;
    await getAuthSettings(SIGN_IN_ORG_ID);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('[auth] email-link sign-in disabled: email is not configured'));

    emailConfigured = true;
    now += 61_000;
    expect(types(await getAuthSettings(SIGN_IN_ORG_ID))).toEqual(['email-link']);
  });

  it('picks up a config change without a restart', async () => {
    expect(await getAllowedEmailDomains(SIGN_IN_ORG_ID)).toEqual(['example.com']);

    secretValues.set('secret:GOOGLE_SECRET', 'g-secret');
    stored = cfg(ACME_GOOGLE);
    const s = await getAuthSettings(SIGN_IN_ORG_ID);
    expect(s.allowedEmailDomains).toEqual(['acme.com', 'acme.co.uk']);
    expect(s.providers).toEqual([{ type: 'google', clientId: 'g-id', clientSecret: 'g-secret' }]);
  });

  it('reuses resolved secrets for the same config, then re-resolves after the TTL', async () => {
    stored = cfg(ACME_GOOGLE);
    secretValues.set('secret:GOOGLE_SECRET', 'old');
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).providers).toEqual([{ type: 'google', clientId: 'g-id', clientSecret: 'old' }]);
    await getAuthSettings(SIGN_IN_ORG_ID);
    expect(resolveSecretRef).toHaveBeenCalledTimes(1);

    // Rotated in Settings → Admin → Secrets: same config version, new value.
    secretValues.set('secret:GOOGLE_SECRET', 'new');
    now += 61_000;
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).providers).toEqual([{ type: 'google', clientId: 'g-id', clientSecret: 'new' }]);
  });

  it('shows a provider once its missing secret is stored, and warns once meanwhile', async () => {
    stored = cfg(ACME_GOOGLE);
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).providers).toEqual([]);
    now += 61_000;
    await getAuthSettings(SIGN_IN_ORG_ID);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith('[auth] google sign-in disabled: Secret reference "secret:GOOGLE_SECRET": no org secret named "GOOGLE_SECRET"');

    secretValues.set('secret:GOOGLE_SECRET', 'g-secret');
    now += 61_000;
    expect(types(await getAuthSettings(SIGN_IN_ORG_ID))).toEqual(['google']);
  });

  it('serves the last good settings when the org config stops loading', async () => {
    secretValues.set('secret:GOOGLE_SECRET', 'g-secret');
    stored = cfg(ACME_GOOGLE);
    const good = await getAuthSettings(SIGN_IN_ORG_ID);
    expect(good.allowedEmailDomains).toEqual(['acme.com', 'acme.co.uk']);

    loadError = new Error('stored version 7 no longer validates');
    invalidateAuthSettingsCache();
    expect(await getAuthSettings(SIGN_IN_ORG_ID)).toEqual(good);
    expect(await getAllowedEmailDomains(SIGN_IN_ORG_ID)).toEqual(['acme.com', 'acme.co.uk']);
    expect(console.error).toHaveBeenCalledWith('[auth] could not load the org config; serving the last good sign-in settings', loadError);
  });

  // The env fallback is the declared pack's domain and the deployment's AUTH_* env:
  // serving it to an install whose stored policy can't be read would admit
  // the wrong people and clear its users' sessions.
  it('refuses to guess when the org config has never loaded in this process', async () => {
    vi.stubEnv('AUTH_TRUSTED_HEADER', 'X-Email');
    stored = cfg(ACME_GOOGLE);
    loadError = new Error('connect ECONNREFUSED');
    await expect(getAuthSettings(SIGN_IN_ORG_ID)).rejects.toThrow('Sign-in settings unavailable');
    await expect(getAllowedEmailDomains(SIGN_IN_ORG_ID)).rejects.toThrow('Sign-in settings unavailable');
    expect(console.error).toHaveBeenCalledWith('[auth] could not load the org config; sign-in unavailable until it loads', loadError);

    // Recovers on its own once the config loads again.
    loadError = null;
    secretValues.set('secret:GOOGLE_SECRET', 'g-secret');
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).allowedEmailDomains).toEqual(['acme.com', 'acme.co.uk']);
  });

  it('keeps a newer save as the last good settings when an older resolution finishes later', async () => {
    // Version A is still waiting on its secret when version B is saved.
    let releaseA!: (value: string) => void;
    resolveSecretRef.mockImplementationOnce(() => new Promise<string>((resolve) => (releaseA = resolve)));
    stored = cfg(ACME_GOOGLE);
    const pendingA = getAuthSettings(SIGN_IN_ORG_ID);
    await vi.waitFor(() => expect(resolveSecretRef).toHaveBeenCalled());

    stored = cfg('org: { allowedEmailDomains: [b.com] }');
    invalidateAuthSettingsCache();
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).allowedEmailDomains).toEqual(['b.com']);
    releaseA('g-secret');
    await pendingA;

    loadError = new Error('down');
    invalidateAuthSettingsCache();
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).allowedEmailDomains).toEqual(['b.com']);
  });

  it('retries a secret that failed for a non-secret reason within seconds, not the full TTL', async () => {
    stored = cfg(ACME_GOOGLE);
    resolveSecretRef.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).providers).toEqual([]);

    secretValues.set('secret:GOOGLE_SECRET', 'g-secret');
    now += 1_000;
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).providers).toEqual([]);
    now += 5_000;
    expect(types(await getAuthSettings(SIGN_IN_ORG_ID))).toEqual(['google']);
  });

  it('keeps a missing secret for the full TTL', async () => {
    stored = cfg(ACME_GOOGLE);
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).providers).toEqual([]);
    secretValues.set('secret:GOOGLE_SECRET', 'g-secret');
    now += 6_000;
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).providers).toEqual([]);
    expect(resolveSecretRef).toHaveBeenCalledTimes(1);
  });

  it('logs a lasting problem again after a while rather than once per process', async () => {
    stored = cfg(ACME_GOOGLE);
    await getAuthSettings(SIGN_IN_ORG_ID);
    now += 61_000;
    await getAuthSettings(SIGN_IN_ORG_ID);
    expect(console.warn).toHaveBeenCalledTimes(1);
    now += 10 * 60_000;
    await getAuthSettings(SIGN_IN_ORG_ID);
    expect(console.warn).toHaveBeenCalledTimes(2);

    loadError = new Error('down');
    await getAuthSettings(SIGN_IN_ORG_ID);
    await getAuthSettings(SIGN_IN_ORG_ID);
    expect(console.error).toHaveBeenCalledTimes(1);
    now += 10 * 60_000;
    await getAuthSettings(SIGN_IN_ORG_ID);
    expect(console.error).toHaveBeenCalledTimes(2);
  });
});
