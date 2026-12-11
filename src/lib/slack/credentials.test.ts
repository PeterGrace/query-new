import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptSecret, type EncryptedSecret } from '@/lib/org-config/secret-crypto';
import { SINGLE_ORG_ID } from '@/lib/db/schema';

/**
 * getSlackCredentials: an org's Slack app comes from its own integrations.slack,
 * its refs resolved by the real secrets store (resolveSecretRef) over an
 * in-memory org_secrets. Only the deployment's org falls back to the env, and
 * only while it saved no Slack section.
 */

const OTHER_ORG = '00000000-0000-0000-0000-0000000000b2';

/** org_secrets, by org then name. */
const secretRows = new Map<string, EncryptedSecret & { name: string; orgId: string }>();
const render = (where: SQL) => new PgDialect().sqlToQuery(where);
vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        // resolveSecretRef's lookup: the org, then the name.
        where: async (where: SQL) => {
          const [orgId, name] = render(where).params;
          const row = secretRows.get(`${orgId}/${name}`);
          return row ? [row] : [];
        },
      }),
    }),
  },
}));

/** Each org's stored integrations section; absent = nothing saved. */
const integrations = new Map<string, Record<string, unknown>>();
const getOrgSection = vi.fn(async (orgId: string, name: string) => (name === 'integrations' ? integrations.get(orgId) : undefined));
vi.mock('@/lib/org-config/current', () => ({ getOrgSection }));

const { getSlackCredentials, getSlackClient, invalidateSlackCredentialsCache } = await import('./credentials');

function saveSecret(orgId: string, name: string, value: string) {
  secretRows.set(`${orgId}/${name}`, { orgId, name, ...encryptSecret(name, value) });
}
const slackSection = (slack: Record<string, unknown>) => ({ slack });
const ORG_REFS = { enabled: true, botTokenRef: 'secret:ACME_SLACK_BOT', signingSecretRef: 'secret:ACME_SLACK_SIGNING' };

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.stubEnv('ENCRYPTION_SECRET', 'test-encryption-secret----------');
  vi.stubEnv('SLACK_BOT_TOKEN', 'xoxb-deployment');
  vi.stubEnv('SLACK_SIGNING_SECRET', 'deployment-signing');
  secretRows.clear();
  integrations.clear();
  getOrgSection.mockClear();
  invalidateSlackCredentialsCache();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  warn.mockRestore();
});

describe('getSlackCredentials', () => {
  it("falls back to the env for the deployment's org with nothing saved", async () => {
    expect(await getSlackCredentials(SINGLE_ORG_ID)).toEqual({ botToken: 'xoxb-deployment', signingSecret: 'deployment-signing' });
  });

  it("falls back to the env for the deployment's org whose saved config has no Slack section", async () => {
    integrations.set(SINGLE_ORG_ID, {});
    expect(await getSlackCredentials(SINGLE_ORG_ID)).toEqual({ botToken: 'xoxb-deployment', signingSecret: 'deployment-signing' });
  });

  it("is null for the deployment's org with nothing saved and no env token", async () => {
    vi.stubEnv('SLACK_BOT_TOKEN', '');
    expect(await getSlackCredentials(SINGLE_ORG_ID)).toBeNull();
  });

  it("ignores the env's example placeholders, so a copied .env.local.example has no Slack and no webhook", async () => {
    vi.stubEnv('SLACK_SIGNING_SECRET', 'your-signing-secret');
    expect(await getSlackCredentials(SINGLE_ORG_ID)).toEqual({ botToken: 'xoxb-deployment', signingSecret: '' });
    vi.stubEnv('SLACK_BOT_TOKEN', 'xoxb-your-bot-token');
    expect(await getSlackCredentials(SINGLE_ORG_ID)).toBeNull();
  });

  it("never gives another org without a Slack section the deployment's env", async () => {
    expect(await getSlackCredentials(OTHER_ORG)).toBeNull();
    integrations.set(OTHER_ORG, {});
    expect(await getSlackCredentials(OTHER_ORG)).toBeNull();
    expect(await getSlackClient(OTHER_ORG)).toBeNull();
  });

  it("resolves an org's secret: refs from its own secrets", async () => {
    saveSecret(OTHER_ORG, 'ACME_SLACK_BOT', 'xoxb-acme');
    saveSecret(OTHER_ORG, 'ACME_SLACK_SIGNING', 'acme-signing');
    integrations.set(OTHER_ORG, slackSection(ORG_REFS));
    expect(await getSlackCredentials(OTHER_ORG)).toEqual({ botToken: 'xoxb-acme', signingSecret: 'acme-signing' });
  });

  it("uses the deployment's org's saved section over the env", async () => {
    saveSecret(SINGLE_ORG_ID, 'ACME_SLACK_BOT', 'xoxb-saved');
    saveSecret(SINGLE_ORG_ID, 'ACME_SLACK_SIGNING', 'saved-signing');
    integrations.set(SINGLE_ORG_ID, slackSection(ORG_REFS));
    expect(await getSlackCredentials(SINGLE_ORG_ID)).toEqual({ botToken: 'xoxb-saved', signingSecret: 'saved-signing' });
  });

  it("doesn't read another org's secret of the same name", async () => {
    saveSecret(SINGLE_ORG_ID, 'ACME_SLACK_BOT', 'xoxb-deployment-saved');
    saveSecret(SINGLE_ORG_ID, 'ACME_SLACK_SIGNING', 'deployment-saved-signing');
    integrations.set(OTHER_ORG, slackSection(ORG_REFS));
    expect(await getSlackCredentials(OTHER_ORG)).toBeNull();
  });

  it('is null when the section is disabled, with no env fallback even for the deployment org', async () => {
    saveSecret(OTHER_ORG, 'ACME_SLACK_BOT', 'xoxb-acme');
    saveSecret(OTHER_ORG, 'ACME_SLACK_SIGNING', 'acme-signing');
    integrations.set(OTHER_ORG, slackSection({ ...ORG_REFS, enabled: false }));
    integrations.set(SINGLE_ORG_ID, slackSection({ enabled: false }));
    expect(await getSlackCredentials(OTHER_ORG)).toBeNull();
    expect(await getSlackCredentials(SINGLE_ORG_ID)).toBeNull();
  });

  it("refuses another org's env: refs, so its section can't name the deployment's token", async () => {
    integrations.set(OTHER_ORG, slackSection({ enabled: true, botTokenRef: 'env:SLACK_BOT_TOKEN', signingSecretRef: 'env:SLACK_SIGNING_SECRET' }));
    expect(await getSlackCredentials(OTHER_ORG)).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('only secret: references'));
  });

  it("resolves the deployment's org's env: refs (the pack's)", async () => {
    integrations.set(SINGLE_ORG_ID, slackSection({ enabled: true, botTokenRef: 'env:SLACK_BOT_TOKEN', signingSecretRef: 'env:SLACK_SIGNING_SECRET' }));
    expect(await getSlackCredentials(SINGLE_ORG_ID)).toEqual({ botToken: 'xoxb-deployment', signingSecret: 'deployment-signing' });
  });

  it("ignores the example placeholders behind a section's refs too", async () => {
    vi.stubEnv('SLACK_SIGNING_SECRET', 'your-signing-secret');
    const envRefs = { enabled: true, botTokenRef: 'env:SLACK_BOT_TOKEN', signingSecretRef: 'env:SLACK_SIGNING_SECRET' };
    integrations.set(SINGLE_ORG_ID, slackSection(envRefs));
    expect(await getSlackCredentials(SINGLE_ORG_ID)).toEqual({ botToken: 'xoxb-deployment', signingSecret: '' });
    vi.stubEnv('SLACK_BOT_TOKEN', 'xoxb-your-bot-token');
    integrations.set(SINGLE_ORG_ID, slackSection({ ...envRefs }));
    expect(await getSlackCredentials(SINGLE_ORG_ID)).toBeNull();

    saveSecret(OTHER_ORG, 'ACME_SLACK_BOT', 'xoxb-acme');
    saveSecret(OTHER_ORG, 'ACME_SLACK_SIGNING', 'your-signing-secret');
    integrations.set(OTHER_ORG, slackSection(ORG_REFS));
    expect(await getSlackCredentials(OTHER_ORG)).toEqual({ botToken: 'xoxb-acme', signingSecret: '' });
  });

  it('is null while a referenced secret is not saved', async () => {
    saveSecret(OTHER_ORG, 'ACME_SLACK_BOT', 'xoxb-acme');
    integrations.set(OTHER_ORG, slackSection(ORG_REFS));
    expect(await getSlackCredentials(OTHER_ORG)).toBeNull();
  });

  it('reuses resolved secrets until the section changes', async () => {
    saveSecret(OTHER_ORG, 'ACME_SLACK_BOT', 'xoxb-acme');
    saveSecret(OTHER_ORG, 'ACME_SLACK_SIGNING', 'acme-signing');
    integrations.set(OTHER_ORG, slackSection(ORG_REFS));
    await getSlackCredentials(OTHER_ORG);

    saveSecret(OTHER_ORG, 'ACME_SLACK_BOT', 'xoxb-rotated');
    expect((await getSlackCredentials(OTHER_ORG))?.botToken).toBe('xoxb-acme');

    // A config save hands out a new section object (the org-config NOTIFY).
    integrations.set(OTHER_ORG, slackSection({ ...ORG_REFS }));
    expect((await getSlackCredentials(OTHER_ORG))?.botToken).toBe('xoxb-rotated');
  });
});
