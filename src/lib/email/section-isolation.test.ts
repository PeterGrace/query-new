import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORG = 'org-a';

/**
 * A bad email section stays the email feature's problem: sign-in reads its own
 * sections. Real org-config reader and sign-in settings over a mocked store row.
 */

vi.mock('@/lib/db/pg-notify', () => ({ subscribeToOrgConfigChanges: () => () => {} }));
let orgYaml = '';
vi.mock('@/lib/org-config/store', () => ({
  getLatestOrgConfigVersion: async () => ({ version: 1, schemaVersion: 1, orgYaml, semanticYaml: '', knowledgeMd: '' }),
}));
vi.mock('@/lib/org-config/secrets', () => ({ resolveSecretRef: async () => 'unused' }));

const { invalidateOrgConfigCache } = await import('@/lib/org-config/current');
const { getAuthSettings, invalidateAuthSettingsCache } = await import('@/lib/auth/config');
const { SIGN_IN_ORG_ID } = await import('@/lib/auth/sign-in-org');
const { getEmailStatus } = await import('./settings');

const SIGN_IN = 'org:\n  allowedEmailDomains: [acme.com]\n';

beforeEach(() => {
  invalidateOrgConfigCache();
  invalidateAuthSettingsCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('an invalid email section', () => {
  it('leaves sign-in working and turns email off with the reason', async () => {
    orgYaml = `${SIGN_IN}email:\n  provider: smtp\n  from: not-an-address\n`;
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const auth = await getAuthSettings(SIGN_IN_ORG_ID);
    expect(auth.source).toBe('org-config');
    expect(auth.allowedEmailDomains).toEqual(['acme.com']);

    const status = await getEmailStatus(ORG);
    expect(status.configured).toBe(false);
    expect(!status.configured && status.error).toMatch(/email\.from|email\.smtp/);
  });

  it('is read like any other section once valid', async () => {
    orgYaml = `${SIGN_IN}email:\n  provider: resend\n  from: mail@acme.com\n  resend:\n    apiKeyRef: secret:RESEND\n`;
    expect(await getEmailStatus(ORG)).toEqual({ configured: true, sender: { source: 'org-config', provider: 'resend', from: 'mail@acme.com' } });
  });
});
