import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { cachedClient, clientKey, connectorSecret, connectorSettings, type ClientSlot } from './settings';
import type { ConnectorSetup } from './types';

// The org.yaml sections as the loader parses them.
const orgSections = (orgYaml: string) => parseOrgConfigFiles({ orgYaml }).org;

const secrets = vi.fn(async (ref: string) => `value-of-${ref}`);
const setup = (orgYaml: string | undefined): ConnectorSetup => ({
  config: orgYaml === undefined ? undefined : orgSections(orgYaml),
  deploymentEnv: true,
  secrets,
  enabled: new Set(),
});

afterEach(() => {
  vi.unstubAllEnvs();
  secrets.mockClear();
});

describe('connectorSettings', () => {
  it('hands the tools the env while no config is stored', () => {
    expect(connectorSettings(setup(undefined), 'linear')).toEqual({ source: 'env' });
  });

  it('hands the tools the stored section and the secret resolver', () => {
    const settings = connectorSettings(setup('integrations:\n  linear:\n    apiKeyRef: secret:LINEAR\n'), 'linear');
    expect(settings).toMatchObject({ source: 'org-config', config: { apiKeyRef: 'secret:LINEAR', enabled: true } });
    expect(settings.source === 'org-config' && settings.secrets).toBe(secrets);
  });

  // Fail closed: a stored config that leaves an integration out or off must
  // never fall through to the env credentials.
  it('throws when a stored config leaves the integration out or turns it off', () => {
    expect(() => connectorSettings(setup(''), 'linear')).toThrow('The linear integration is not enabled in the org config');
    expect(() => connectorSettings(setup('integrations:\n  linear:\n    enabled: false\n'), 'linear')).toThrow(
      'The linear integration is not enabled in the org config',
    );
  });
});

describe('connectorSecret', () => {
  it('reads the env var the tool always read while no config is stored', async () => {
    vi.stubEnv('LINEAR_API_KEY', 'lin_env');
    expect(await connectorSecret({ source: 'env' }, () => undefined, 'LINEAR_API_KEY')).toBe('lin_env');
    vi.stubEnv('LINEAR_API_KEY', '');
    await expect(connectorSecret({ source: 'env' }, () => undefined, 'LINEAR_API_KEY')).rejects.toThrow(
      'LINEAR_API_KEY environment variable is not set',
    );
    expect(secrets).not.toHaveBeenCalled();
  });

  it('resolves the section\'s ref, not the env var, once a config is stored', async () => {
    vi.stubEnv('LINEAR_API_KEY', 'lin_env');
    const settings = connectorSettings(setup('integrations:\n  linear:\n    apiKeyRef: secret:LINEAR\n'), 'linear');
    expect(await connectorSecret(settings, (c) => c.apiKeyRef, 'LINEAR_API_KEY')).toBe('value-of-secret:LINEAR');
    expect(secrets).toHaveBeenCalledWith('secret:LINEAR');
  });
});

describe('clientKey', () => {
  it('is a digest: stable, different per settings, and never contains them', () => {
    const key = clientKey('https://x.supabase.co', 'sb_secret_value');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).toBe(clientKey('https://x.supabase.co', 'sb_secret_value'));
    expect(key).not.toBe(clientKey('https://x.supabase.co', 'sb_rotated_value'));
    expect(key).not.toContain('sb_secret_value');
  });
});

describe('cachedClient', () => {
  it('reuses the client for the same key, and replaces it for a new one', () => {
    const holder: ClientSlot<{ id: number }> = {};
    let built = 0;
    const create = () => ({ id: ++built });
    const a = cachedClient(holder, 'k1', create);
    expect(cachedClient(holder, 'k1', create)).toBe(a);
    const b = cachedClient(holder, 'k2', create);
    expect(b).not.toBe(a);
    expect(cachedClient(holder, 'k2', create)).toBe(b);
    expect(built).toBe(2);
  });
});
