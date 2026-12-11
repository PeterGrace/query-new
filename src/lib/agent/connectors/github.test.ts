import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { appKeyPem } from '../tools/__fixtures__/github-app';
import type { ConnectorContext, ConnectorSections } from './types';

// An org other than the deployment's: its credentials are "secret:" refs only.
const ORG_A = '00000000-0000-0000-0000-0000000000a1';

// The org secrets store, by reference; a missing one fails as resolveSecretRef does.
const secretValues = vi.hoisted(() => new Map<string, string>());
vi.mock('@/lib/org-config/secrets', () => {
  class OrgSecretError extends Error {}
  return {
    OrgSecretError,
    resolveSecretRef: async (ref: string) => {
      const value = secretValues.get(ref);
      if (value === undefined) throw new OrgSecretError(`Secret reference "${ref}" is not set`);
      return value;
    },
  };
});

const { githubConnector } = await import('./github');

const PAT_CONFIG = 'integrations:\n  github:\n    repos: [Acme/Web, acme/api]\n    tokenRef: secret:GITHUB_TOKEN\n';
const OFF_CONFIG = PAT_CONFIG.replace('github:\n', 'github:\n    enabled: false\n');

const sections = (orgYaml: string) => parseOrgConfigFiles({ orgYaml }).org as ConnectorSections;
const context = (orgYaml: string) =>
  ({
    orgId: ORG_A,
    connectors: { config: sections(orgYaml), deploymentEnv: false, secrets: async () => '', enabled: new Set(['github']) },
  }) as unknown as ConnectorContext;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const defaultFetch = async (url: string, _init?: RequestInit) => {
  // Code search answers from the repo its query is pinned to.
  if (url.includes('/search/code')) {
    const repo = /repo:(\S+)/.exec(decodeURIComponent(url))?.[1];
    return json({ total_count: 1, items: [{ path: 'src/events.ts', repository: { full_name: repo }, text_matches: [{ fragment: 'track("project_created")' }] }] });
  }
  if (/\/repos\/[^/]+\/[^/]+\/installation$/.test(url)) return json({ id: 42 });
  const exchange = url.match(/\/app\/installations\/(\d+)\/access_tokens$/);
  if (exchange) {
    return json({ token: `inst-${exchange[1]}`, expires_at: '2099-01-01T00:00:00Z', permissions: {}, repository_selection: 'selected' }, 201);
  }
  const file = url.match(/\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/);
  return new Response(file ? `${file[2]} from ${file[1]}` : 'unexpected', { status: 200 });
};
const fetchMock = vi.fn(defaultFetch);
const authorizationFor = (pathEnd: string) =>
  (fetchMock.mock.calls.find(([url]) => url.endsWith(pathEnd))?.[1]?.headers as Record<string, string>).Authorization;

beforeEach(() => {
  secretValues.clear();
  fetchMock.mockReset().mockImplementation(defaultFetch);
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('githubConnector', () => {
  it('is off without a github section, the env included, and on only while its section is enabled', async () => {
    // The dbt connector's env never turns these tools on.
    vi.stubEnv('GITHUB_PERSONAL_ACCESS_TOKEN', 'pat');
    expect(await githubConnector.health(undefined, true)).toEqual({ status: 'unconfigured', source: 'env', missing: ['integrations.github'] });
    expect(await githubConnector.health(undefined, false)).toEqual({ status: 'unconfigured', source: 'org-config' });
    expect(await githubConnector.health(sections('integrations: {}\n'), true)).toEqual({ status: 'unconfigured', source: 'org-config' });
    expect(await githubConnector.health(sections(PAT_CONFIG), false)).toEqual({ status: 'ok', source: 'org-config' });
    expect(await githubConnector.health(sections(OFF_CONFIG), true)).toEqual({ status: 'disabled', source: 'org-config' });
  });

  it('reads a listed repo with the token, whatever case the call names it in', async () => {
    secretValues.set('secret:GITHUB_TOKEN', 'github_pat_x');
    const result = await githubConnector.execute('get_github_file', { repo: 'acme/web', path: 'src/track.ts' }, context(PAT_CONFIG));
    expect(result).toEqual({ type: 'data', data: 'src/track.ts from Acme/Web', modelData: 'src/track.ts from Acme/Web' });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['https://api.github.com/repos/Acme/Web/contents/src/track.ts']);
    expect(authorizationFor('/contents/src/track.ts')).toBe('Bearer github_pat_x');
  });

  it('refuses a repo the config does not list, before any request', async () => {
    await expect(githubConnector.execute('get_github_file', { repo: 'acme/secrets', path: 'README.md' }, context(PAT_CONFIG))).rejects.toThrow(
      'The GitHub tools only read Acme/Web, acme/api; "acme/secrets" is not one of them.',
    );
    await expect(githubConnector.execute('search_github_code', { repo: 'other/web', query: 'x' }, context(PAT_CONFIG))).rejects.toThrow(
      '"other/web" is not one of them',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a path that would leave the repo, before any request', async () => {
    await expect(
      githubConnector.execute('get_github_file', { repo: 'acme/api', path: '../../other/repo/contents/x' }, context(PAT_CONFIG)),
    ).rejects.toThrow('get_github_file can\'t read "../../other/repo/contents/x": it has a ".." segment.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('pins code search to the one repo named, even against another listed repo', async () => {
    secretValues.set('secret:GITHUB_TOKEN', 'github_pat_x');
    const result = await githubConnector.execute('search_github_code', { repo: 'ACME/API', query: 'project_created', path: 'src' }, context(PAT_CONFIG));
    expect(decodeURIComponent(fetchMock.mock.calls[0][0])).toBe('https://api.github.com/search/code?q=repo:acme/api path:src project_created');
    expect(result).toMatchObject({ type: 'data', data: { total_count: 1, files: [{ path: 'src/events.ts', text_matches: ['track("project_created")'] }] } });

    fetchMock.mockClear();
    await expect(githubConnector.execute('search_github_code', { repo: 'acme/api', query: 'x repo:acme/web' }, context(PAT_CONFIG))).rejects.toThrow(
      'search_github_code only searches the repository acme/api; drop repo:acme/web from the query.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('drops a search whose results come from another repo', async () => {
    secretValues.set('secret:GITHUB_TOKEN', 'github_pat_x');
    fetchMock.mockImplementationOnce(async () => json({ total_count: 1, items: [{ path: 'x', repository: { full_name: 'acme/web' }, text_matches: [] }] }));
    await expect(githubConnector.execute('search_github_code', { repo: 'acme/api', query: 'x' }, context(PAT_CONFIG))).rejects.toThrow(
      'GitHub code search for "x" returned files outside acme/api',
    );
  });

  it('names the GitHub tools when a file is cut for the model', async () => {
    secretValues.set('secret:GITHUB_TOKEN', 'github_pat_x');
    fetchMock.mockImplementationOnce(async () => new Response('x'.repeat(50_000)));
    const result = await githubConnector.execute('get_github_file', { repo: 'acme/api', path: 'big.ts' }, context(PAT_CONFIG));
    expect(result.type === 'data' && result.modelData).toContain(
      'Call get_github_file with offset: 40000 for the next part, or use search_github_code to find a specific part.',
    );
  });

  it('authenticates as the org\'s GitHub App when one is set, finding the installation from the repo owner', async () => {
    secretValues.set('secret:GITHUB_APP_KEY', appKeyPem());
    const orgYaml = 'integrations:\n  github:\n    repos: [acme/api]\n    appId: 1001\n    privateKeyRef: secret:GITHUB_APP_KEY\n';
    await githubConnector.execute('get_github_file', { repo: 'acme/api', path: 'README.md' }, context(orgYaml));
    const urls = fetchMock.mock.calls.map(([url]) => url);
    expect(urls).toContain('https://api.github.com/repos/acme/api/installation');
    expect(urls).toContain('https://api.github.com/app/installations/42/access_tokens');
    expect(authorizationFor('/contents/README.md')).toBe('Bearer inst-42');
  });

  it('names integrations.github, not dbt, when its credentials are unusable', async () => {
    await expect(githubConnector.execute('get_github_file', { repo: 'acme/api', path: 'README.md' }, context(PAT_CONFIG))).rejects.toThrow(
      'No usable GitHub credentials for the github integration: Secret reference "secret:GITHUB_TOKEN" is not set',
    );
    secretValues.set('secret:GITHUB_APP_KEY', appKeyPem());
    const badInstallation = 'integrations:\n  github:\n    repos: [acme/api]\n    appId: 1002\n    installationId: abc\n    privateKeyRef: secret:GITHUB_APP_KEY\n';
    await expect(githubConnector.execute('get_github_file', { repo: 'acme/api', path: 'README.md' }, context(badInstallation))).rejects.toThrow(
      'The GitHub App installation id (integrations.github.installationId) must be a positive integer',
    );
  });

  it('runs only in a run\'s org, and not under a section that turns it off', async () => {
    const args = { repo: 'acme/api', path: 'README.md' };
    expect(await githubConnector.execute('get_github_file', args, { ...context(PAT_CONFIG), orgId: undefined })).toEqual({
      type: 'error',
      error: 'The GitHub tools need the run\'s org',
    });
    await expect(githubConnector.execute('get_github_file', args, context(OFF_CONFIG))).rejects.toThrow('The github integration is not enabled in the org config');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
