import { describe, expect, it } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import type { AuthSections, EmailSection } from '@/lib/org-config/schema';
import { findSelfLockout as findOrgSelfLockout } from './lockout';

// The deployment's own org unless a test names another.
const findSelfLockout = (
  email: string,
  next: AuthSections,
  env: Record<string, string | undefined>,
  resolve: (ref: string) => Promise<string>,
  emailSection: EmailSection | undefined,
  orgId: string = SINGLE_ORG_ID,
) => findOrgSelfLockout(email, next, env, resolve, emailSection, orgId);

const PROD = { NODE_ENV: 'production' };

function sections(allowedEmailDomains: string[], providers: AuthSections['auth']['providers']): AuthSections {
  return { org: { id: 'acme', allowedEmailDomains, starterQuestions: [], settings: { sessionsDefaultVisibility: 'private', workflowsDefaultVisibility: 'private', dashboardRecertifyAfterDays: 90 } }, auth: { providers } } as AuthSections;
}

const secrets: Record<string, string> = { 'secret:GOOGLE': 'g-secret' };
async function resolveSecret(ref: string): Promise<string> {
  if (ref in secrets) return secrets[ref];
  throw Object.assign(new Error(`Org secret "${ref}" is not set`), { name: 'OrgSecretMissingError' });
}

const GOOGLE = { type: 'google' as const, clientId: 'id', clientSecretRef: 'secret:GOOGLE' };

describe('findSelfLockout', () => {
  it('allows a config that admits the admin with a working method', async () => {
    expect(await findSelfLockout('ann@acme.com', sections(['acme.com'], [GOOGLE]), PROD, resolveSecret, undefined)).toBeNull();
  });

  it("refuses when the admin's domain is not allowed", async () => {
    const reason = await findSelfLockout('ann@acme.com', sections(['other.com'], [GOOGLE]), PROD, resolveSecret, undefined);
    expect(reason).toContain('ann@acme.com');
    expect(reason).toContain('other.com');
  });

  it('refuses when no domain is allowed', async () => {
    expect(await findSelfLockout('ann@acme.com', sections([], []), PROD, resolveSecret, undefined)).toMatch(/No email domain/);
  });

  it('refuses when every method would be left out in production', async () => {
    const missing = { ...GOOGLE, clientSecretRef: 'secret:MISSING' };
    const reason = await findSelfLockout(
      'ann@acme.com',
      sections(['acme.com'], [missing, { type: 'trusted-header', emailHeader: 'X-Email' }, { type: 'dev' }]),
      PROD,
      resolveSecret,
      undefined,
    );
    expect(reason).toMatch(/No sign-in method would be available/);
    expect(reason).toContain('secret:MISSING');
    expect(reason).toContain('AUTH_TRUSTED_HEADER=X-Email');
    // Names refs, never values.
    expect(reason).not.toContain('g-secret');
  });

  it('counts a secret that cannot be read right now as missing (fails closed)', async () => {
    const reason = await findSelfLockout('ann@acme.com', sections(['acme.com'], [GOOGLE]), PROD, async () => {
      throw new Error('connection refused');
    }, undefined);
    expect(reason).toMatch(/No sign-in method/);
  });

  it('keeps one usable method enough', async () => {
    const missing = { ...GOOGLE, clientSecretRef: 'secret:MISSING' };
    expect(await findSelfLockout('ann@acme.com', sections(['acme.com'], [missing, GOOGLE]), PROD, resolveSecret, undefined)).toBeNull();
  });

  it('falls back to the deployment env methods when the config lists none', async () => {
    expect(await findSelfLockout('ann@acme.com', sections(['acme.com'], []), { ...PROD, AUTH_TRUSTED_HEADER: 'X-Email' }, resolveSecret, undefined)).toBeNull();
    expect(await findSelfLockout('ann@acme.com', sections(['acme.com'], []), PROD, resolveSecret, undefined)).toMatch(/No sign-in method/);
  });

  describe('in an org other than the deployment\'s', () => {
    const OTHER_ORG = '00000000-0000-0000-0000-0000000000b2';
    const ENV = { ...PROD, AUTH_TRUSTED_HEADER: 'X-Email', AUTH_GOOGLE_ID: 'env-id', AUTH_GOOGLE_SECRET: 'env-secret' };

    it('does not count the deployment\'s env methods when the config lists none', async () => {
      const reason = await findSelfLockout('ann@acme.com', sections(['acme.com'], []), ENV, resolveSecret, undefined, OTHER_ORG);
      expect(reason).toMatch(/^No sign-in method would be available after saving/);
      expect(reason).toContain('does not use the deployment');
      // The deployment's own org with the same config is rescued by them.
      expect(await findSelfLockout('ann@acme.com', sections(['acme.com'], []), ENV, resolveSecret, undefined)).toBeNull();
    });

    it('allows an empty provider list outside production via dev login, not the env methods', async () => {
      const dev = { ...ENV, NODE_ENV: 'development' };
      expect(await findSelfLockout('ann@acme.com', sections(['acme.com'], []), dev, resolveSecret, undefined, OTHER_ORG)).toBeNull();
    });

    it('allows a config with a working method of its own', async () => {
      expect(await findSelfLockout('ann@acme.com', sections(['acme.com'], [GOOGLE]), ENV, resolveSecret, undefined, OTHER_ORG)).toBeNull();
    });

    it('still refuses its own method that cannot be used, whatever the env offers', async () => {
      const missing = { ...GOOGLE, clientSecretRef: 'secret:MISSING' };
      const reason = await findSelfLockout('ann@acme.com', sections(['acme.com'], [missing]), ENV, resolveSecret, undefined, OTHER_ORG);
      expect(reason).toMatch(/^No sign-in method would be available/);
      expect(reason).toContain('secret:MISSING');
    });

    it('refuses an admin outside the allowed domains as before', async () => {
      expect(await findSelfLockout('ann@acme.com', sections(['other.com'], [GOOGLE]), ENV, resolveSecret, undefined, OTHER_ORG)).toMatch(/not on the allowed domains/);
    });
  });

  it('refuses when the only method left is an env Entra provider with a multi-tenant issuer', async () => {
    const entra = {
      ...PROD,
      AUTH_MICROSOFT_ENTRA_ID_ID: 'entra-id',
      AUTH_MICROSOFT_ENTRA_ID_SECRET: 'entra-secret',
      AUTH_MICROSOFT_ENTRA_ID_ISSUER: 'https://login.microsoftonline.com/common/v2.0',
    };
    const reason = await findSelfLockout('ann@acme.com', sections(['acme.com'], []), entra, resolveSecret, undefined);
    expect(reason).toMatch(/No sign-in method/);
    expect(reason).toContain('multi-tenant');
    const singleTenant = { ...entra, AUTH_MICROSOFT_ENTRA_ID_ISSUER: 'https://login.microsoftonline.com/0f1e2d3c-aaaa-bbbb-cccc-123456789abc/v2.0' };
    expect(await findSelfLockout('ann@acme.com', sections(['acme.com'], []), singleTenant, resolveSecret, undefined)).toBeNull();
  });

  it("accepts a trusted-header pack's sign-in on its deployment", async () => {
    const pack = sections(['example.com'], [{ type: 'trusted-header', emailHeader: 'X-Auth-Request-Email' }]);
    expect(await findSelfLockout('ann@example.com', pack, { ...PROD, AUTH_TRUSTED_HEADER: 'X-Auth-Request-Email' }, resolveSecret, undefined)).toBeNull();
  });

  describe('an email-link-only config', () => {
    const emailLink = sections(['acme.com'], [{ type: 'email-link' }]);
    const SECTION = { provider: 'resend', from: 'noreply@acme.com', resend: { apiKeyRef: 'secret:RESEND' } } as EmailSection;
    const FIXED = { ...PROD, AUTH_URL: 'https://insights.acme.com' };
    const ENV_SENDER = { ...FIXED, EMAIL_PROVIDER: 'resend', EMAIL_FROM: 'noreply@acme.com' };

    it("is no lockout when the saved config's email section configures a sender", async () => {
      expect(await findSelfLockout('ann@acme.com', emailLink, FIXED, resolveSecret, SECTION)).toBeNull();
    });

    it('is no lockout when the deployment env configures a sender', async () => {
      expect(await findSelfLockout('ann@acme.com', emailLink, ENV_SENDER, resolveSecret, undefined)).toBeNull();
    });

    it('is a lockout with no sender anywhere, or an unusable env one', async () => {
      const reason = await findSelfLockout('ann@acme.com', emailLink, FIXED, resolveSecret, undefined);
      expect(reason).toMatch(/No sign-in method would be available/);
      expect(reason).toContain('email-link sign-in disabled: email is not configured');
      expect(await findSelfLockout('ann@acme.com', emailLink, { ...ENV_SENDER, EMAIL_FROM: 'not an address' }, resolveSecret, undefined)).toMatch(/No sign-in method/);
    });

    it('is a lockout, naming AUTH_URL, when the deployment sets no AUTH_URL', async () => {
      const reason = await findSelfLockout('ann@acme.com', emailLink, PROD, resolveSecret, SECTION);
      expect(reason).toMatch(/No sign-in method would be available/);
      expect(reason).toContain('the deployment must set AUTH_URL');
    });
  });
});
