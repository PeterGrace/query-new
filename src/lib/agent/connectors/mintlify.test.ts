import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { mintlifyConnector } from './mintlify';
import type { ConnectorContext } from './types';

const fetchStub = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{}'));

beforeEach(() => {
  fetchStub.mockClear();
  vi.stubGlobal('fetch', fetchStub);
  vi.stubEnv('MINTLIFY_TOKEN', 'mint_env');
  vi.stubEnv('MINTLIFY_PRODUCT_ID', 'proj_env');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const context = (orgYaml: string) =>
  ({
    connectors: { config: parseOrgConfigFiles({ orgYaml }).org, deploymentEnv: true, secrets: async (ref: string) => `value-of-${ref}`, enabled: new Set(['mintlify']) },
  }) as unknown as ConnectorContext;
const call = async (orgYaml: string) => {
  await mintlifyConnector.execute('mintlify_get_assistant_caller_stats', {}, context(orgYaml));
  const [url, init] = fetchStub.mock.calls[0];
  return { path: new URL(url).pathname, auth: (init?.headers as Record<string, string>).Authorization };
};

describe('mintlifyConnector', () => {
  it('reads the env while a stored config has no mintlify section', async () => {
    expect(await call('integrations: {}\n')).toEqual({ path: '/v1/analytics/proj_env/assistant/caller-stats', auth: 'Bearer mint_env' });
  });

  it('reads the stored section, not the env, once there is one', async () => {
    const orgYaml = 'integrations:\n  mintlify:\n    tokenRef: secret:MINT\n    projectIdRef: secret:MINT_PROJECT\n';
    expect(await call(orgYaml)).toEqual({
      path: '/v1/analytics/value-of-secret%3AMINT_PROJECT/assistant/caller-stats',
      auth: 'Bearer value-of-secret:MINT',
    });
  });

  it('does not fall back to the env for a section that turns it off', async () => {
    await expect(mintlifyConnector.execute('mintlify_get_assistant_caller_stats', {}, context('integrations:\n  mintlify:\n    enabled: false\n'))).rejects.toThrow(
      'The mintlify integration is not enabled in the org config',
    );
    expect(fetchStub).not.toHaveBeenCalled();
  });
});
