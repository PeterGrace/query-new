import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Sign-in settings read through the real stored-config path: store row →
 * readStoredOrgConfig (current.ts) → getAuthSettings. Only the database row,
 * the secrets store, the email status and NOTIFY are mocked.
 */

type Row = { version: number; schemaVersion: number; orgYaml: string; semanticYaml: string; knowledgeMd: string };
let latest: Row | null = null;
vi.mock('@/lib/org-config/store', () => ({ getLatestOrgConfigVersion: async () => latest }));
vi.mock('@/lib/db/pg-notify', () => ({
  subscribeToOrgConfigChanges: () => () => {},
  subscribeToProfileAccessChanges: () => () => {},
}));
vi.mock('@/lib/org-config/secrets', () => ({
  resolveSecretRef: async (ref: string) => {
    if (ref === 'secret:GOOGLE_SECRET') return 'google-secret';
    const err = new Error(`Secret reference "${ref}": not found`);
    err.name = 'OrgSecretError';
    throw err;
  },
}));
vi.mock('@/lib/email/settings', () => ({ getEmailStatus: async () => ({ configured: false }) }));
vi.mock('./setup', () => ({ getFirstRunOwners: async () => [] }));

const { getAuthSettings, invalidateAuthSettingsCache } = await import('./config');
const { SIGN_IN_ORG_ID } = await import('./sign-in-org');
const { invalidateOrgConfigCache } = await import('@/lib/org-config/current');

const GOOGLE = '    - type: google\n      clientId: g\n      clientSecretRef: secret:GOOGLE_SECRET\n';
const OKTA = '    - type: oidc\n      issuer: https://acme.okta.com\n      clientId: o\n      clientSecretRef: env:OKTA_CLIENT_SECRET\n';
const DOMAINS = 'org:\n  allowedEmailDomains: [acme.com]\n';

function store(orgYaml: string): void {
  latest = { version: (latest?.version ?? 0) + 1, schemaVersion: 1, orgYaml, semanticYaml: '', knowledgeMd: '' };
}

const types = async () => (await getAuthSettings(SIGN_IN_ORG_ID)).providers.map((p) => p.type);

describe('getAuthSettings over a stored version', () => {
  beforeEach(() => {
    latest = null;
    invalidateOrgConfigCache();
    invalidateAuthSettingsCache();
    globalThis._authSettingsLastGood = undefined;
    globalThis._authSettingsLogged = undefined;
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Every env method the fallback could offer, so offering any of them shows.
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('QN_PACKS_DIR', 'src/lib/org-config/__fixtures__/packs');
    vi.stubEnv('ORG_CONFIG_PACK', 'example');
    vi.stubEnv('AUTH_GOOGLE_ID', 'env-google');
    vi.stubEnv('AUTH_GOOGLE_SECRET', 'env-google-secret');
    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://env.example.com');
    vi.stubEnv('AUTH_OIDC_ID', 'env-oidc');
    vi.stubEnv('AUTH_OIDC_SECRET', 'env-oidc-secret');
    vi.stubEnv('AUTH_TRUSTED_HEADER', 'X-Auth-Request-Email');
    vi.stubEnv('AUTH_DEV_LOGIN', 'true');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('offers nothing, not the env methods, when every stored method is left out on read', async () => {
    store(DOMAINS + 'auth:\n  providers:\n' + OKTA);
    const s = await getAuthSettings(SIGN_IN_ORG_ID);
    expect([s.source, s.allowedEmailDomains, s.providers]).toEqual(['org-config', ['acme.com'], []]);
  });

  it('outside production offers only dev login, as for any stored config, when every stored method is left out', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    store(DOMAINS + 'auth:\n  providers:\n' + OKTA + OKTA.replace('acme.okta.com', 'other.okta.com'));
    expect(await types()).toEqual(['dev']);
  });

  it('offers only the stored methods that are kept when some are left out', async () => {
    store(DOMAINS + 'auth:\n  providers:\n' + OKTA + GOOGLE);
    expect((await getAuthSettings(SIGN_IN_ORG_ID)).providers).toEqual([{ type: 'google', clientId: 'g', clientSecret: 'google-secret' }]);
  });

  it('uses the env methods when nothing is stored', async () => {
    const s = await getAuthSettings(SIGN_IN_ORG_ID);
    expect(s.source).toBe('env');
    expect(s.providers.map((p) => p.type)).toEqual(['google', 'oidc', 'trusted-header', 'dev']);
  });

  it.each([
    ['an empty providers list', DOMAINS + 'auth:\n  providers: []\n'],
    ['no auth section', DOMAINS],
  ])('uses the env methods when the stored config has %s', async (_name, orgYaml) => {
    store(orgYaml);
    const s = await getAuthSettings(SIGN_IN_ORG_ID);
    expect(s.source).toBe('org-config');
    expect(s.providers.map((p) => p.type)).toEqual(['google', 'oidc', 'trusted-header', 'dev']);
  });
});
