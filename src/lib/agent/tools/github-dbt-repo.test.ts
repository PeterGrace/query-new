import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgConfig } from '@/lib/org-config/schema';
import type { EncryptedSecret } from '@/lib/org-config/secret-crypto';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { appKeyPem } from './__fixtures__/github-app';
import { MAX_RESPONSE_BYTES } from './mcp-tools';

// env: refs and the env fallback are the deployment's own org's (ORG); the
// org secrets store is tested on another (ORG_A), so a dropped org id, which
// defaults to SINGLE_ORG_ID, finds no row.
const ORG = SINGLE_ORG_ID;
const ORG_A = '00000000-0000-0000-0000-0000000000a1';

let saved: OrgConfig | undefined;
vi.mock('@/lib/org-config/current', () => ({ getOrgSection: async (_orgId: string, name: 'integrations') => saved?.org[name] }));

// app.org_secrets in memory, behind the real resolveSecretRef: its only lookup
// is `where(and(eq(orgSecrets.orgId, orgId), eq(orgSecrets.name, name)))`, so the
// bound parameters are the org and the name. Rows here are all ORG_A's.
const secretRows = new Map<string, EncryptedSecret>();
vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async (where: SQL) => {
          const [orgId, name] = new PgDialect().sqlToQuery(where).params as string[];
          const row = orgId === ORG_A ? secretRows.get(name) : undefined;
          return row ? [row] : [];
        },
      }),
    }),
  },
}));

const { executeGetDbtFile, executeGetMetricsDocs, executeSearchDbtCode } = await import('./github');
const { parseOrgConfigFiles } = await import('@/lib/org-config/loader');
const { encryptSecret } = await import('@/lib/org-config/secret-crypto');

const saveSecret = (name: string, value: string) => secretRows.set(name, encryptSecret(name, value));

// Example Co's fixture pack declared by name (dbt root dbt_project/, metricsDocPath dbt_project/docs/metrics.md).
const declareExamplePack = () => {
  vi.stubEnv('QN_PACKS_DIR', 'src/lib/org-config/__fixtures__/packs');
  vi.stubEnv('ORG_CONFIG_PACK', 'example');
};

/** A saved config whose dbt section is `repo` plus `extra` (YAML lines under dbt:). */
const configured = (repo: string, extra = '    tokenRef: env:GITHUB_PERSONAL_ACCESS_TOKEN\n') =>
  parseOrgConfigFiles({ orgYaml: `integrations:\n  dbt:\n    repo: ${repo}\n${extra}` });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const defaultFetch = async (url: string, _init?: RequestInit) => {
  if (url.includes('/search/code')) return json({ total_count: 0, items: [] });
  // App auth: the installation lookup gives each owner its own id, and the
  // token exchange hands back a token naming the installation it was for.
  const lookup = url.match(/\/repos\/([^/]+)\/[^/]+\/installation$/);
  if (lookup) return json({ id: lookup[1].length });
  const exchange = url.match(/\/app\/installations\/(\d+)\/access_tokens$/);
  if (exchange) {
    return json({ token: `inst-${exchange[1]}`, expires_at: '2099-01-01T00:00:00Z', permissions: {}, repository_selection: 'all' }, 201);
  }
  const file = url.match(/\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/);
  return new Response(file ? `${file[2]} from ${file[1]}` : 'unexpected', { status: 200 });
};
const fetchMock = vi.fn(defaultFetch);
const requestedUrls = () => fetchMock.mock.calls.map(([url]) => decodeURIComponent(url));
const authorizationFor = (pathEnd: string) =>
  (fetchMock.mock.calls.find(([url]) => url.endsWith(pathEnd))?.[1]?.headers as Record<string, string>).Authorization;

/** Whether the App JWT in a "bearer <jwt>" header is signed by `publicKey`. */
const signedBy = (header: string, publicKey: KeyObject) => {
  const [head, payload, signature] = header.replace(/^bearer /i, '').split('.');
  return verify('sha256', Buffer.from(`${head}.${payload}`), publicKey, Buffer.from(signature, 'base64url'));
};

beforeEach(() => {
  saved = undefined;
  secretRows.clear();
  // Reset, not clear: a ...Once response a failed test left unconsumed would
  // otherwise answer the next test's first request.
  fetchMock.mockReset().mockImplementation(defaultFetch);
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('ENCRYPTION_SECRET', 'test-encryption-secret----------');
  vi.stubEnv('ORG_CONFIG_PACK', '');
  // PAT auth, so no request goes out for an App installation.
  vi.stubEnv('GITHUB_APP_ID', '');
  vi.stubEnv('GITHUB_APP_PRIVATE_KEY', '');
  vi.stubEnv('GITHUB_APP_INSTALLATION_ID', '');
  vi.stubEnv('GITHUB_PERSONAL_ACCESS_TOKEN', 'pat');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the dbt tools repo', () => {
  it('is the saved config\'s dbt repo, not GITHUB_DBT_REPO', async () => {
    saved = configured('acme/analytics-dbt');
    vi.stubEnv('GITHUB_DBT_REPO', 'env/repo');
    await executeGetDbtFile(ORG, { path: 'models/a.sql' });
    await executeSearchDbtCode(ORG, { query: 'int_x' });
    expect(requestedUrls()).toEqual([
      'https://api.github.com/repos/acme/analytics-dbt/contents/models/a.sql',
      'https://api.github.com/search/code?q=repo:acme/analytics-dbt int_x',
    ]);
  });

  it('falls back to GITHUB_DBT_REPO when no config is saved', async () => {
    vi.stubEnv('GITHUB_DBT_REPO', 'env/repo');
    await executeGetDbtFile(ORG, { path: 'models/a.sql' });
    await executeSearchDbtCode(ORG, { query: 'int_x' });
    expect(requestedUrls()).toEqual([
      'https://api.github.com/repos/env/repo/contents/models/a.sql',
      'https://api.github.com/search/code?q=repo:env/repo int_x',
    ]);
  });

  it('refuses a GITHUB_DBT_REPO with a dot segment before any request, so it cannot reach another repo', async () => {
    // The env repo skips the org config schema; "./acme" + "contents/README.md" would read acme/contents.
    vi.stubEnv('GITHUB_DBT_REPO', './acme');
    await expect(executeGetDbtFile(ORG, { path: 'contents/README.md' })).rejects.toThrow('Invalid GitHub repo "./acme": expected "owner/name"');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is an error, before any request, when nothing configures one', async () => {
    vi.stubEnv('GITHUB_DBT_REPO', '');
    for (const cfg of [undefined, parseOrgConfigFiles({})]) {
      saved = cfg;
      await expect(executeGetDbtFile(ORG, { path: 'models/a.sql' })).rejects.toThrow('dbt repository is not configured');
      await expect(executeSearchDbtCode(ORG, { query: 'int_x' })).rejects.toThrow('dbt repository is not configured');
      await expect(executeGetMetricsDocs(ORG, { topics: undefined })).rejects.toThrow('dbt repository is not configured');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is an error when a saved config has no dbt integration, even with GITHUB_DBT_REPO set', async () => {
    saved = parseOrgConfigFiles({});
    vi.stubEnv('GITHUB_DBT_REPO', 'env/repo');
    await expect(executeGetDbtFile(ORG, { path: 'models/a.sql' })).rejects.toThrow('dbt repository is not configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("another org than the deployment's", () => {
  const OTHER_ORG = '00000000-0000-0000-0000-0000000000b2';

  it('never falls back to GITHUB_DBT_REPO or the declared pack', async () => {
    vi.stubEnv('GITHUB_DBT_REPO', 'env/repo');
    declareExamplePack();
    await expect(executeGetDbtFile(OTHER_ORG, { path: 'models/a.sql' })).rejects.toThrow('dbt repository is not configured');
    await expect(executeSearchDbtCode(OTHER_ORG, { query: 'int_x' })).rejects.toThrow('dbt repository is not configured');
    await expect(executeGetMetricsDocs(OTHER_ORG, { topics: undefined })).rejects.toThrow('dbt repository is not configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is refused an env: credential ref, so the deployment's GitHub token is never sent", async () => {
    saved = configured('beta/dbt');
    await expect(executeGetDbtFile(OTHER_ORG, { path: 'models/a.sql' })).rejects.toThrow(
      'Secret reference "env:GITHUB_PERSONAL_ACCESS_TOKEN": only secret: references can be used in this organization',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('search_dbt_code scope', () => {
  // A token that can't be resolved (secretRows starts empty in every test, so
  // unlike an env: ref no machine's environment can supply it): a refusal
  // checked after the credential lookup would fail with "No usable GitHub
  // credentials" instead.
  const unusableCredentials = () => configured('acme/dbt', '    tokenRef: secret:MISSING_TOKEN\n');
  /** GitHub's answer to the next code search: `items` as returned. */
  const searchAnswers = (items: object[]) => fetchMock.mockResolvedValueOnce(json({ total_count: items.length, items }));

  it('refuses a query that names another repo before any credential lookup or request', async () => {
    saved = unusableCredentials();
    await expect(executeSearchDbtCode(ORG, { query: 'secret repo:acme/infra' })).rejects.toThrow(
      'search_dbt_code only searches the dbt repository acme/dbt; drop repo:acme/infra from the query.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a path that carries a qualifier before any credential lookup or request', async () => {
    saved = unusableCredentials();
    await expect(executeSearchDbtCode(ORG, { query: 'int_x', path: 'models org:acme' })).rejects.toThrow('may only contain');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a query ending in a bare NOT before any credential lookup or request', async () => {
    saved = unusableCredentials();
    await expect(executeSearchDbtCode(ORG, { query: 'int_x NOT' })).rejects.toThrow('search_dbt_code needs a search term after NOT.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a query with an OR before any credential lookup or request', async () => {
    saved = unusableCredentials();
    await expect(executeSearchDbtCode(ORG, { query: 'int_x OR secret' })).rejects.toThrow("search_dbt_code can't take OR");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns the configured repo's matches, whatever the case of its name", async () => {
    saved = configured('acme/dbt');
    searchAnswers([{ path: 'models/a.sql', repository: { full_name: 'Acme/dbt' }, text_matches: [{ fragment: 'int_x' }] }]);
    expect(await executeSearchDbtCode(ORG, { query: 'int_x' })).toEqual({ total_count: 1, files: [{ path: 'models/a.sql', text_matches: ['int_x'] }] });
  });

  it("is an error, not a result, when GitHub answers with another repo's files", async () => {
    saved = configured('acme/dbt');
    searchAnswers([
      { path: 'models/a.sql', repository: { full_name: 'acme/dbt' } },
      { path: 'secrets.yml', repository: { full_name: 'acme/infra' } },
    ]);
    await expect(executeSearchDbtCode(ORG, { query: 'int_x' })).rejects.toThrow('GitHub code search for "int_x" returned files outside acme/dbt');
  });

  it('is an error, not a result, when a match names no repository', async () => {
    saved = configured('acme/dbt');
    searchAnswers([{ path: 'models/a.sql' }]);
    await expect(executeSearchDbtCode(ORG, { query: 'int_x' })).rejects.toThrow('GitHub code search for "int_x" returned files outside acme/dbt');
  });
});

describe('get_dbt_file paths', () => {
  it.each([
    '../secrets.yml',
    '/etc/passwd',
    'models\\a.sql',
    'models/a\u0000.sql',
    '%2e%2e/secrets.yml',
    'dbt_project/\uD800',
    '../../payroll/contents/salaries.csv',
    'models/../../../payroll/contents/x',
    './a.sql',
    'models//a.sql',
    'models/a%2F..%2F..\\b?.sql',
  ])(
    'refuses %j before any credential lookup or request',
    async (path) => {
      // The secret is never saved, so a credential lookup would fail with a different error.
      saved = configured('acme/dbt', '    tokenRef: secret:github-token\n');
      await expect(executeGetDbtFile(ORG, { path })).rejects.toThrow(`get_dbt_file can't read ${JSON.stringify(path)}`);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('encode each path segment, so nothing in one can leave the repo', async () => {
    saved = configured('acme/dbt');
    await executeGetDbtFile(ORG, { path: 'models/a%2Fb?.sql' });
    expect(new URL(fetchMock.mock.calls[0][0]).pathname).toBe('/repos/acme/dbt/contents/models/a%252Fb%3F.sql');
  });

  it('reads a repo-root file outside a saved dbt root', async () => {
    saved = configured('acme/dbt', '    tokenRef: env:GITHUB_PERSONAL_ACCESS_TOKEN\n    root: transform/\n');
    expect(await executeGetDbtFile(ORG, { path: 'docs/glossary.md' })).toBe('docs/glossary.md from acme/dbt');
  });

  it.each([
    'docs/domain_context/README.md',
    'docs/domain_context/turn_sessionization.md',
    'docs/domain_context/mrr_lock_and_rebuild_contracts.md',
    'docker/data-mcp/app/resources/tables.md',
  ])("reads a repo-root doc %j under the declared pack's dbt root (dbt_project/)", async (path) => {
    vi.stubEnv('GITHUB_DBT_REPO', 'example-co/analytics-dbt');
    declareExamplePack();
    expect(await executeGetDbtFile(ORG, { path })).toBe(`${path} from example-co/analytics-dbt`);
    expect(requestedUrls()).toEqual([`https://api.github.com/repos/example-co/analytics-dbt/contents/${path}`]);
  });

  it('requests a file with a literal "%" in its name, sending "%" as %25', async () => {
    saved = configured('acme/dbt');
    await executeGetDbtFile(ORG, { path: 'docs/100%_coverage.md' });
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.github.com/repos/acme/dbt/contents/docs/100%25_coverage.md');
  });

  it('sends "?" and "#" as part of the path, not as a query or fragment', async () => {
    saved = configured('acme/dbt');
    await executeGetDbtFile(ORG, { path: 'models/a.sql?ref=other' });
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.github.com/repos/acme/dbt/contents/models/a.sql%3Fref%3Dother');
  });
});

describe('the dbt tools stay inside the configured repo', () => {
  beforeEach(() => {
    saved = configured('acme/dbt');
  });

  it.each([
    { query: 'password repo:acme/payroll' },
    { query: 'secret org:acme' },
    { query: 'key (user:someone)' },
    { query: 'token -repo:acme/payroll' },
    { query: 'token REPO:acme/payroll' },
  ])('refuse a search that names another scope: %o', async (args) => {
    await expect(executeSearchDbtCode(ORG, args)).rejects.toThrow('search_dbt_code only searches the dbt repository acme/dbt');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuse a path with a space, which would carry its own qualifiers past path:', async () => {
    await expect(executeSearchDbtCode(ORG, { query: 'x', path: 'models repo:acme/payroll' })).rejects.toThrow('may only contain');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still search with a path and words that only contain "repo"', async () => {
    await executeSearchDbtCode(ORG, { query: 'repository_id', path: 'models/staging' });
    expect(requestedUrls()).toEqual(['https://api.github.com/search/code?q=repo:acme/dbt path:models/staging repository_id']);
  });
});

describe('the metrics doc', () => {
  const DOC = '# Metrics\n\n## Overview\nRead first.\n\n## ARR\nSELECT 1\n\n## DAU\nSELECT 2';
  const withDoc = (extra: string) => configured('acme/dbt', `    tokenRef: env:GITHUB_PERSONAL_ACCESS_TOKEN\n${extra}`);

  it('is read from the saved config\'s metricsDocPath and scoped with its core sections', async () => {
    saved = withDoc('    metricsDocPath: docs/metrics.md\n    metricsDocCoreSections: [Overview]\n');
    fetchMock.mockImplementationOnce(async () => new Response(DOC));
    const out = await executeGetMetricsDocs(ORG, { topics: ['ARR'] });
    expect(requestedUrls()).toEqual(['https://api.github.com/repos/acme/dbt/contents/docs/metrics.md']);
    expect(out).toContain('## Overview\nRead first.');
    expect(out).toContain('## ARR\nSELECT 1');
    expect(out).not.toContain('SELECT 2');
  });

  it('is scoped to the topics alone when no core sections are configured', async () => {
    saved = withDoc('    metricsDocPath: docs/metrics-core.md\n');
    fetchMock.mockImplementationOnce(async () => new Response(DOC));
    const out = await executeGetMetricsDocs(ORG, { topics: ['ARR'] });
    expect(out).toContain('## ARR\nSELECT 1');
    expect(out).not.toContain('Read first.');
  });

  it('is an error, before any request, when the saved config names no doc', async () => {
    saved = withDoc('    root: dbt_project/\n');
    declareExamplePack();
    await expect(executeGetMetricsDocs(ORG, { topics: ['ARR'] })).rejects.toThrow('No metrics doc is configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('with no saved config, is located by the declared pack, on the GITHUB_DBT_REPO repo', async () => {
    vi.stubEnv('GITHUB_DBT_REPO', 'env/repo');
    declareExamplePack();
    expect(await executeGetMetricsDocs(ORG, { topics: undefined })).toBe('dbt_project/docs/metrics.md from env/repo');
  });

  it('is an error, before any request, when the saved metricsDocPath leaves the repo', async () => {
    saved = withDoc('    metricsDocPath: ../payroll/contents/salaries.md\n');
    await expect(executeGetMetricsDocs(ORG, { topics: undefined })).rejects.toThrow('Invalid path');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('with no saved config and no pack, is an error before any request', async () => {
    vi.stubEnv('GITHUB_DBT_REPO', 'env/repo');
    await expect(executeGetMetricsDocs(ORG, { topics: undefined })).rejects.toThrow('No metrics doc is configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('the dbt tools credentials', () => {
  it('come from the saved config\'s tokenRef, not the env token', async () => {
    vi.stubEnv('ACME_GITHUB_TOKEN', 'acme-pat');
    saved = configured('acme/dbt', '    tokenRef: env:ACME_GITHUB_TOKEN\n');
    await executeGetDbtFile(ORG, { path: 'models/a.sql' });
    expect(authorizationFor('/models/a.sql')).toBe('Bearer acme-pat');
  });

  it('resolve a "secret:NAME" token from the org secrets store', async () => {
    saveSecret('DBT_TOKEN', 'stored-pat');
    saved = configured('acme/dbt', '    tokenRef: secret:DBT_TOKEN\n');
    await executeGetDbtFile(ORG_A, { path: 'models/a.sql' });
    expect(authorizationFor('/models/a.sql')).toBe('Bearer stored-pat');
  });

  it('use the configured GitHub App, with a raw PEM from the store and the configured installation', async () => {
    saveSecret('DBT_APP_KEY', appKeyPem());
    saved = configured('acme/dbt', '    appId: 7\n    installationId: 42\n    privateKeyRef: secret:DBT_APP_KEY\n');
    await executeGetDbtFile(ORG_A, { path: 'models/a.sql' });
    expect(requestedUrls().filter((u) => u.endsWith('/installation'))).toEqual([]);
    expect(authorizationFor('/models/a.sql')).toBe('Bearer inst-42');
  });

  it('refuse a non-numeric installation id before calling GitHub, without failing the config', async () => {
    saveSecret('DBT_APP_KEY', appKeyPem());
    // The schema accepts it, so a stored config holding one still loads.
    saved = configured('acme/dbt', '    appId: 7\n    installationId: abc\n    privateKeyRef: secret:DBT_APP_KEY\n');
    const result = JSON.stringify(await executeGetDbtFile(ORG_A, { path: 'models/a.sql' }).catch((e: Error) => e.message));
    expect(result).toContain('must be a positive integer');
    expect(requestedUrls().some((u) => u.includes('/app/installations/'))).toBe(false);
  });

  it('fall through to the token when the App key can\'t be read, like the env pair', async () => {
    saveSecret('ACME_GITHUB_TOKEN', 'acme-pat');
    saved = configured('acme/dbt', '    appId: 7\n    privateKeyRef: secret:MISSING_KEY\n    tokenRef: secret:ACME_GITHUB_TOKEN\n');
    await executeGetDbtFile(ORG_A, { path: 'models/a.sql' });
    expect(authorizationFor('/models/a.sql')).toBe('Bearer acme-pat');
  });

  it('never fall back to env credentials, and name the references without any value', async () => {
    vi.stubEnv('GITHUB_APP_ID', '1');
    vi.stubEnv('GITHUB_APP_PRIVATE_KEY', Buffer.from(appKeyPem()).toString('base64'));
    saveSecret('OTHER', 'other-value');
    saved = configured('acme/dbt', '    appId: 7\n    privateKeyRef: secret:MISSING_KEY\n    tokenRef: env:UNSET_TOKEN\n');
    const error = await executeGetDbtFile(ORG, { path: 'models/a.sql' }).then(
      () => null,
      (e: Error) => e,
    );
    expect(error?.message).toBe(
      'No usable GitHub credentials for the dbt integration: Secret reference "secret:MISSING_KEY": no org secret named "MISSING_KEY"; Secret reference "env:UNSET_TOKEN": environment variable UNSET_TOKEN is not set',
    );
    expect(error?.message).not.toContain('pat');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('summarise a reference that fails to decrypt instead of echoing the error', async () => {
    saveSecret('DBT_TOKEN', 'stored-pat');
    vi.stubEnv('ENCRYPTION_SECRET', 'a-different-key-----------------');
    saved = configured('acme/dbt', '    tokenRef: secret:DBT_TOKEN\n');
    await expect(executeGetDbtFile(ORG_A, { path: 'models/a.sql' })).rejects.toThrow(
      'No usable GitHub credentials for the dbt integration: secret reference "secret:DBT_TOKEN" could not be resolved',
    );
  });

  it('with no saved config, come from env as before', async () => {
    vi.stubEnv('GITHUB_DBT_REPO', 'env/repo');
    await executeGetDbtFile(ORG, { path: 'models/a.sql' });
    expect(authorizationFor('/models/a.sql')).toBe('Bearer pat');
    vi.stubEnv('GITHUB_PERSONAL_ACCESS_TOKEN', '');
    await expect(executeGetDbtFile(ORG, { path: 'models/b.sql' })).rejects.toThrow('No GitHub credentials configured');
  });
});

describe('caches after the dbt settings change', () => {
  it('fetches the metrics doc afresh for a new repo or path, and reuses each one\'s own', async () => {
    const withDoc = (repo: string, path: string) =>
      configured(repo, `    tokenRef: env:GITHUB_PERSONAL_ACCESS_TOKEN\n    metricsDocPath: ${path}\n`);
    saved = withDoc('docs-a/dbt', 'metrics.md');
    expect(await executeGetMetricsDocs(ORG, { topics: undefined })).toBe('metrics.md from docs-a/dbt');
    saved = withDoc('docs-b/dbt', 'metrics.md');
    expect(await executeGetMetricsDocs(ORG, { topics: undefined })).toBe('metrics.md from docs-b/dbt');
    saved = withDoc('docs-a/dbt', 'docs/kpis.md');
    expect(await executeGetMetricsDocs(ORG, { topics: undefined })).toBe('docs/kpis.md from docs-a/dbt');
    saved = withDoc('docs-a/dbt', 'metrics.md');
    expect(await executeGetMetricsDocs(ORG, { topics: undefined })).toBe('metrics.md from docs-a/dbt');
    expect(requestedUrls()).toEqual([
      'https://api.github.com/repos/docs-a/dbt/contents/metrics.md',
      'https://api.github.com/repos/docs-b/dbt/contents/metrics.md',
      'https://api.github.com/repos/docs-a/dbt/contents/docs/kpis.md',
    ]);
  });

  it('resolves the App installation afresh for a new owner, and once per owner', async () => {
    vi.stubEnv('DBT_APP_KEY', Buffer.from(appKeyPem()).toString('base64'));
    const app = (repo: string) => configured(repo, '    appId: 1\n    privateKeyRef: env:DBT_APP_KEY\n');

    saved = app('own/dbt');
    await executeGetDbtFile(ORG, { path: 'models/a.sql' });
    saved = app('owner2/dbt');
    await executeGetDbtFile(ORG, { path: 'models/b.sql' });
    saved = app('OWN/other');
    await executeGetDbtFile(ORG, { path: 'models/c.sql' });

    expect(requestedUrls().filter((u) => u.endsWith('/installation'))).toEqual([
      'https://api.github.com/repos/own/dbt/installation',
      'https://api.github.com/repos/owner2/dbt/installation',
    ]);
    expect(authorizationFor('/repos/own/dbt/contents/models/a.sql')).toBe('Bearer inst-3');
    expect(authorizationFor('/repos/owner2/dbt/contents/models/b.sql')).toBe('Bearer inst-6');
    expect(authorizationFor('/repos/OWN/other/contents/models/c.sql')).toBe('Bearer inst-3');
  });

  it('signs with the new key after the App key changes', async () => {
    const [first, second] = [appKeyPem(), appKeyPem()];
    saveSecret('DBT_APP_KEY', first);
    saved = configured('rot/dbt', '    appId: 9\n    installationId: 5\n    privateKeyRef: secret:DBT_APP_KEY\n');
    await executeGetDbtFile(ORG_A, { path: 'models/a.sql' });
    saveSecret('DBT_APP_KEY', second);
    // A different installation id, so octokit's token cache can't answer for the new key.
    saved = configured('rot/dbt', '    appId: 9\n    installationId: 6\n    privateKeyRef: secret:DBT_APP_KEY\n');
    await executeGetDbtFile(ORG_A, { path: 'models/b.sql' });
    const jwts = fetchMock.mock.calls
      .filter(([url]) => url.endsWith('/access_tokens'))
      .map(([, init]) => (init?.headers as Record<string, string>).authorization);
    expect(jwts).toHaveLength(2);
    expect(signedBy(jwts[0], createPublicKey(first))).toBe(true);
    expect(signedBy(jwts[1], createPublicKey(second))).toBe(true);
  });
});

describe('a GitHub answer over MAX_RESPONSE_BYTES', () => {
  /** A body one 1 MB chunk past MAX_RESPONSE_BYTES, streamed from one reused chunk so the test holds little of it. */
  const oversized = () => {
    const chunk = new Uint8Array(1024 * 1024);
    let left = MAX_RESPONSE_BYTES / chunk.length + 1;
    return new Response(new ReadableStream<Uint8Array>({ pull: (c) => (left-- > 0 ? c.enqueue(chunk) : c.close()) }));
  };

  it('fails the file read, the code search and the metrics doc rather than being read whole', async () => {
    saved = configured('acme/dbt', '    tokenRef: env:GITHUB_PERSONAL_ACCESS_TOKEN\n    metricsDocPath: docs/metrics-huge.md\n');
    fetchMock.mockImplementation(async () => oversized());
    const cap = `The body is over ${MAX_RESPONSE_BYTES} bytes`;
    await expect(executeGetDbtFile(ORG, { path: 'models/huge.sql' })).rejects.toThrow(cap);
    await expect(executeSearchDbtCode(ORG, { query: 'int_x' })).rejects.toThrow(cap);
    await expect(executeGetMetricsDocs(ORG, { topics: undefined })).rejects.toThrow(cap);
  });
});
