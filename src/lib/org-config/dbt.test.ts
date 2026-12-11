import { afterEach, describe, expect, it, vi } from 'vitest';
import { dbtCredentials, dbtManifestSource, dbtRepo, dbtRootPrefix, dbtSection } from './dbt';
import { parseOrgConfigFiles } from './loader';

const withDbt = (dbt: string) => parseOrgConfigFiles({ orgYaml: `integrations:\n  dbt:\n${dbt}` });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('dbtRepo', () => {
  it('reads an enabled dbt integration from the saved config, not GITHUB_DBT_REPO', () => {
    vi.stubEnv('GITHUB_DBT_REPO', 'env/repo');
    expect(dbtRepo(withDbt('    repo: acme/analytics-dbt\n    tokenRef: env:GITHUB_PERSONAL_ACCESS_TOKEN\n'), true)).toBe('acme/analytics-dbt');
  });

  it('is null for a saved config without an enabled dbt integration, whatever env says', () => {
    vi.stubEnv('GITHUB_DBT_REPO', 'env/repo');
    expect(dbtRepo(parseOrgConfigFiles({}), true)).toBeNull();
    expect(dbtRepo(withDbt('    enabled: false\n    repo: acme/analytics-dbt\n'), true)).toBeNull();
  });

  it('needs an enabled section with a repo', () => {
    expect(dbtSection(undefined)).toBeNull();
    expect(dbtSection(withDbt('    enabled: false\n    repo: acme/analytics-dbt\n'))?.repo).toBeUndefined();
    expect(dbtSection(withDbt('    repo: acme/analytics-dbt\n    tokenRef: env:T\n'))?.repo).toBe('acme/analytics-dbt');
  });

  it('with no saved config, reads GITHUB_DBT_REPO on every call', () => {
    vi.stubEnv('GITHUB_DBT_REPO', 'first/repo');
    expect(dbtRepo(undefined, true)).toBe('first/repo');
    vi.stubEnv('GITHUB_DBT_REPO', 'second/repo');
    expect(dbtRepo(undefined, true)).toBe('second/repo');
    vi.stubEnv('GITHUB_DBT_REPO', '');
    expect(dbtRepo(undefined, true)).toBeNull();
  });
});

describe("another org than the deployment's (deploymentEnv false)", () => {
  it('has no repo and no credentials from env with no saved config', () => {
    vi.stubEnv('GITHUB_DBT_REPO', 'env/repo');
    vi.stubEnv('GITHUB_APP_ID', '1');
    vi.stubEnv('GITHUB_APP_PRIVATE_KEY', 'env-key');
    vi.stubEnv('GITHUB_PERSONAL_ACCESS_TOKEN', 'env-pat');
    expect(dbtRepo(undefined, false)).toBeNull();
    expect(dbtCredentials(undefined, false)).toEqual({ source: 'org-config' });
    expect(dbtRepo(withDbt('    repo: beta/dbt\n    tokenRef: secret:T\n'), false)).toBe('beta/dbt');
  });
});

describe('dbtRootPrefix', () => {
  it('is the root as a path prefix, or empty for the repo root', () => {
    for (const root of ['dbt_project', 'dbt_project/', './dbt_project', '/dbt_project//']) expect(dbtRootPrefix(root)).toBe('dbt_project/');
    expect(dbtRootPrefix('a/b')).toBe('a/b/');
    for (const root of [undefined, '', '.', './', '/']) expect(dbtRootPrefix(root)).toBe('');
  });
});

describe('dbtCredentials', () => {
  it('with a saved config, is its dbt section\'s references and never env', () => {
    vi.stubEnv('GITHUB_APP_ID', '1');
    vi.stubEnv('GITHUB_APP_PRIVATE_KEY', 'env-key');
    vi.stubEnv('GITHUB_PERSONAL_ACCESS_TOKEN', 'env-pat');
    expect(dbtCredentials(withDbt('    repo: a/b\n    appId: 7\n    installationId: 9\n    privateKeyRef: secret:K\n    tokenRef: env:T\n'), true)).toEqual({
      source: 'org-config',
      appId: '7',
      installationId: '9',
      privateKeyRef: 'secret:K',
      tokenRef: 'env:T',
    });
    expect(dbtCredentials(parseOrgConfigFiles({}), true)).toEqual({ source: 'org-config' });
  });

  it('with no saved config, is the GitHub env, unset values left out', () => {
    vi.stubEnv('GITHUB_APP_ID', '1');
    vi.stubEnv('GITHUB_APP_PRIVATE_KEY', 'env-key');
    vi.stubEnv('GITHUB_APP_INSTALLATION_ID', '');
    vi.stubEnv('GITHUB_PERSONAL_ACCESS_TOKEN', 'env-pat');
    expect(dbtCredentials(undefined, true)).toEqual({ source: 'env', appId: '1', privateKey: 'env-key', token: 'env-pat' });
  });
});

describe('dbtManifestSource', () => {
  const source = (extra: string) => dbtManifestSource(dbtSection(withDbt(`    repo: acme/dbt\n    tokenRef: env:T\n${extra}`)));

  it('prefers the CI artifact to a committed path', () => {
    expect(source('    manifestArtifact: dbt-prod-manifest\n    manifestPath: target/manifest.json\n')).toEqual({ kind: 'artifact', name: 'dbt-prod-manifest' });
  });

  it.each(['./ci/manifest.json', '/ci/manifest.json'])('takes manifestPath %s without its leading ./ or /', (path) => {
    expect(source(`    manifestPath: ${path}\n`)).toEqual({ kind: 'path', path: 'ci/manifest.json' });
  });

  it('is null when neither is set', () => {
    expect(source('')).toBeNull();
  });

  it('is null without an enabled dbt integration', () => {
    expect(dbtManifestSource(null)).toBeNull();
  });

  it('rejects an artifact name with a path in it', () => {
    expect(() => withDbt('    repo: acme/dbt\n    tokenRef: env:T\n    manifestArtifact: a/b\n')).toThrow('GitHub Actions artifact name');
  });
});
