import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACME_MANIFEST } from '@/lib/onboarding/__fixtures__/acme';
import { zipOf } from '@/lib/onboarding/__fixtures__/zip';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import type { OrgConfig } from '@/lib/org-config/schema';
import { appKeyPem } from './__fixtures__/github-app';
import { MAX_RESPONSE_BYTES } from './mcp-tools';

let saved: OrgConfig | undefined;
// The deployment's own org: env: refs resolve only for it.
const ORG = SINGLE_ORG_ID;
vi.mock('@/lib/org-config/current', () => ({ getOrgSection: async (_orgId: string, name: 'integrations') => saved?.org[name] }));

const { getDbtManifest } = await import('./github');
const { ManifestTooLargeError } = await import('@/lib/onboarding/dbt-manifest');
const { parseOrgConfigFiles } = await import('@/lib/org-config/loader');

// The manifest cache is keyed by org, repo and source, so each test uses its own
// repo and none sees another's cached manifest, in any order.

/** A saved config with a PAT-authenticated dbt section for `repo`, plus `extra` YAML lines under dbt:. */
const configured = (repo: string, extra: string) =>
  parseOrgConfigFiles({ orgYaml: `integrations:\n  dbt:\n    repo: ${repo}\n    tokenRef: env:GITHUB_PERSONAL_ACCESS_TOKEN\n${extra}` });

const MANIFEST = JSON.stringify({
  ...ACME_MANIFEST,
  nodes: { ...ACME_MANIFEST.nodes, 'model.acme.fct_orders': { ...ACME_MANIFEST.nodes['model.acme.fct_orders'], original_file_path: 'models/marts/fct_orders.sql' } },
});
const STORAGE = 'https://storage.example/artifact.zip?sig=abc';
const REPO_ID = 7;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const artifact = (id: number, created: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: 'dbt-prod-manifest',
  size_in_bytes: 1000,
  expired: false,
  created_at: created,
  archive_download_url: `https://api.github.com/repos/x/y/actions/artifacts/${id}/zip`,
  workflow_run: { head_branch: 'main', head_repository_id: REPO_ID },
  ...extra,
});

/**
 * Routes: the contents API serves MANIFEST, the repo is REPO_ID with `defaultBranch`, artifact listing returns
 * `artifacts` (or, when `pages` is set, page N of it with a Link to page N+1), artifact 2 redirects to STORAGE,
 * which serves `storage()`.
 */
let artifacts: unknown[] = [];
let pages: unknown[][] = [];
let defaultBranch = 'main';
const zipped = () => new Response(new Uint8Array(zipOf([{ name: 'manifest.json', data: MANIFEST }])));
let storage = zipped;
const route = async (url: string, _init?: RequestInit) => {
  if (url.includes('/contents/')) return new Response(MANIFEST);
  if (/\/repos\/[^/]+\/[^/]+$/.test(url)) return json({ id: REPO_ID, default_branch: defaultBranch });
  if (url.includes('/actions/artifacts?') && pages.length) {
    const n = Number(/&page=(\d+)/.exec(url)?.[1] ?? 1);
    const res = json({ total_count: pages.flat().length, artifacts: pages[n - 1] ?? [] });
    if (n < pages.length) res.headers.set('link', `<${url.replace(/&page=\d+/, '')}&page=${n + 1}>; rel="next", <${url}>; rel="last"`);
    return res;
  }
  if (url.includes('/actions/artifacts?')) return json({ total_count: artifacts.length, artifacts });
  if (url.endsWith('/actions/artifacts/2/zip')) return new Response(null, { status: 302, headers: { location: STORAGE } });
  if (url === STORAGE) return storage();
  return new Response('unexpected', { status: 500 });
};
const fetchMock = vi.fn(route);
const requested = () => fetchMock.mock.calls.map(([url]) => url);
/** A body of `mb` 1 MB chunks (one chunk, reused), so going past a cap costs no memory. */
const megabytes = (mb: number, onCancel = () => {}) => {
  const chunk = new Uint8Array(1024 * 1024);
  let left = mb;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (left-- > 0) controller.enqueue(chunk);
      else controller.close();
    },
    cancel: onCancel,
  });
};
const headersOf = (url: string) => fetchMock.mock.calls.find(([u]) => u === url)?.[1]?.headers as Record<string, string> | undefined;

/**
 * Every manifest-read timeout, as one signal the test fires by hand (no real
 * timer), and the first request whose URL contains `part` (or passes it)
 * hanging until its signal aborts (forever, for a request sent without one).
 * `sent` resolves once that request is made.
 */
const hangOn = (part: string | ((url: string) => boolean)) => {
  const matches = typeof part === 'string' ? (url: string) => url.includes(part) : part;
  const timeout = new AbortController();
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
  let markSent!: () => void;
  const sent = new Promise<void>((resolve) => (markSent = resolve));
  let hung = false;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (hung || !matches(url)) return route(url, init);
    hung = true;
    markSent();
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
  });
  const fire = () => timeout.abort(new DOMException('The operation timed out.', 'TimeoutError'));
  return { sent, fire };
};

beforeEach(() => {
  saved = undefined;
  artifacts = [];
  pages = [];
  defaultBranch = 'main';
  storage = zipped;
  // mockReset, not mockClear: it also drops once-implementations a failed test left unused.
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('ORG_CONFIG_PACK', '');
  vi.stubEnv('GITHUB_PERSONAL_ACCESS_TOKEN', 'pat');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('getDbtManifest', () => {
  it('reads manifestPath from the repo, with model paths under the dbt root', async () => {
    saved = configured('acme/path-dbt', '    root: transform/\n    manifestPath: /ci/manifest.json\n');
    const { manifest, source } = await getDbtManifest(ORG);
    expect(requested()).toEqual(['https://api.github.com/repos/acme/path-dbt/contents/ci/manifest.json']);
    expect(source).toBe('acme/path-dbt:ci/manifest.json');
    expect(manifest.models.find((m) => m.name === 'fct_orders')?.path).toBe('transform/models/marts/fct_orders.sql');
  });

  it('downloads the newest unexpired artifact, ahead of manifestPath', async () => {
    saved = configured('acme/artifact-dbt', '    manifestArtifact: dbt-prod-manifest\n    manifestPath: target/manifest.json\n');
    artifacts = [
      artifact(1, '2026-11-05T10:00:00Z'),
      artifact(3, '2026-11-07T10:00:00Z', { expired: true }),
      artifact(2, '2026-11-06T10:00:00Z'),
    ];
    const { manifest, source } = await getDbtManifest(ORG);
    expect(requested()).toEqual([
      'https://api.github.com/repos/acme/artifact-dbt/actions/artifacts?name=dbt-prod-manifest&per_page=100',
      'https://api.github.com/repos/acme/artifact-dbt',
      'https://api.github.com/repos/x/y/actions/artifacts/2/zip',
      STORAGE,
    ]);
    expect(source).toBe('artifact "dbt-prod-manifest" (created 2026-11-06T10:00:00Z)');
    expect(manifest.models.map((m) => m.name)).toContain('fct_orders');
  });

  it("takes the newest artifact a run on the repo's default branch uploaded, whatever the branch is called", async () => {
    saved = configured('acme/prod-branch-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    defaultBranch = 'production';
    artifacts = [artifact(3, '2026-11-07T10:00:00Z'), artifact(2, '2026-11-06T10:00:00Z', { workflow_run: { head_branch: 'production', head_repository_id: REPO_ID } })];
    await expect(getDbtManifest(ORG)).resolves.toMatchObject({ source: 'artifact "dbt-prod-manifest" (created 2026-11-06T10:00:00Z)' });
  });

  it('skips a newer artifact a run on another branch uploaded', async () => {
    saved = configured('acme/branch-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(3, '2026-11-07T10:00:00Z', { workflow_run: { head_branch: 'feature/x', head_repository_id: REPO_ID } }), artifact(2, '2026-11-06T10:00:00Z')];
    await expect(getDbtManifest(ORG)).resolves.toMatchObject({ source: 'artifact "dbt-prod-manifest" (created 2026-11-06T10:00:00Z)' });
  });

  it("skips a newer artifact a fork's pull request run uploaded, even from a branch named like the default", async () => {
    saved = configured('acme/fork-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(3, '2026-11-07T10:00:00Z', { workflow_run: { head_branch: 'main', head_repository_id: 99 } }), artifact(2, '2026-11-06T10:00:00Z')];
    await expect(getDbtManifest(ORG)).resolves.toMatchObject({ source: 'artifact "dbt-prod-manifest" (created 2026-11-06T10:00:00Z)' });
  });

  it('is an error when no artifact of that name comes from the default branch', async () => {
    saved = configured('acme/no-prod-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(2, '2026-11-06T10:00:00Z', { workflow_run: { head_branch: 'feature/x', head_repository_id: REPO_ID } })];
    await expect(getDbtManifest(ORG)).rejects.toThrow('No unexpired artifact named "dbt-prod-manifest" from a run on acme/no-prod-dbt\'s default branch (main)');
  });

  it('reads further listing pages when branch runs fill the first one', async () => {
    saved = configured('acme/busy-branches-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    const branchRun = { workflow_run: { head_branch: 'feature/x', head_repository_id: REPO_ID } };
    pages = [Array.from({ length: 100 }, (_, i) => artifact(100 + i, '2026-11-07T10:00:00Z', branchRun)), [artifact(2, '2026-11-06T10:00:00Z')]];
    await expect(getDbtManifest(ORG)).resolves.toMatchObject({ source: 'artifact "dbt-prod-manifest" (created 2026-11-06T10:00:00Z)' });
    expect(requested()).toContain('https://api.github.com/repos/acme/busy-branches-dbt/actions/artifacts?name=dbt-prod-manifest&per_page=100&page=2');
  });

  it('stops after 5 listing pages without a default-branch artifact', async () => {
    saved = configured('acme/endless-branches-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    const branchRun = { workflow_run: { head_branch: 'feature/x', head_repository_id: REPO_ID } };
    pages = Array.from({ length: 6 }, (_, p) => (p === 5 ? [artifact(2, '2026-11-01T10:00:00Z')] : [artifact(10 + p, '2026-11-07T10:00:00Z', branchRun)]));
    await expect(getDbtManifest(ORG)).rejects.toThrow("No unexpired artifact named \"dbt-prod-manifest\" from a run on acme/endless-branches-dbt's default branch (main) in its newest 5 listing pages");
    expect(requested().filter((url) => url.includes('/actions/artifacts?'))).toHaveLength(5);
  });

  it('does not follow a next-page link off the GitHub API, where the token would go', async () => {
    saved = configured('acme/odd-link-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (!url.includes('/actions/artifacts?')) return route(url, init);
      const res = json({ total_count: 2, artifacts: [] });
      res.headers.set('link', '<https://evil.example/repos/acme/odd-link-dbt/actions/artifacts?page=2>; rel="next"');
      return res;
    });
    await expect(getDbtManifest(ORG)).rejects.toThrow("No unexpired artifact named \"dbt-prod-manifest\" from a run on acme/odd-link-dbt's default branch (main)");
    expect(requested().some((url) => url.startsWith('https://evil.example'))).toBe(false);
  });

  it('is an error when the repository itself cannot be read', async () => {
    saved = configured('acme/no-repo-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(2, '2026-11-06T10:00:00Z')];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => (url.endsWith('/repos/acme/no-repo-dbt') ? json({ message: 'Not Found' }, 404) : route(url, init)));
    await expect(getDbtManifest(ORG)).rejects.toThrow('GitHub API error 404 reading acme/no-repo-dbt');
  });

  it('sends the token to GitHub for the artifact but not to the storage host it redirects to', async () => {
    saved = configured('acme/token-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(2, '2026-11-06T10:00:00Z')];
    await getDbtManifest(ORG);
    expect(headersOf('https://api.github.com/repos/x/y/actions/artifacts/2/zip')?.Authorization).toBe('Bearer pat');
    expect(headersOf(STORAGE)).toBeUndefined();
  });

  it('names the missing permission when GitHub refuses the artifact listing', async () => {
    saved = configured('acme/forbidden-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    fetchMock.mockResolvedValueOnce(json({ message: 'Resource not accessible by integration' }, 403));
    await expect(getDbtManifest(ORG)).rejects.toThrow('GitHub API error 403 listing artifacts "dbt-prod-manifest" (the GitHub App or token needs Actions: read on the repo)');
  });

  it('names the missing permission on a refused listing even when the repository lookup would fail', async () => {
    saved = configured('acme/forbidden-offline-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/actions/artifacts?')) return json({ message: 'Not Found' }, 404);
      throw new TypeError('fetch failed');
    });
    await expect(getDbtManifest(ORG)).rejects.toThrow('GitHub API error 404 listing artifacts "dbt-prod-manifest" (the GitHub App or token needs Actions: read on the repo)');
    expect(requested()).not.toContain('https://api.github.com/repos/acme/forbidden-offline-dbt');
  });

  it('is an error when every artifact of that name has expired', async () => {
    saved = configured('acme/expired-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(1, '2026-11-05T10:00:00Z', { expired: true })];
    await expect(getDbtManifest(ORG)).rejects.toThrow('No unexpired artifact named "dbt-prod-manifest" from a run on acme/expired-dbt\'s default branch (main)');
  });

  it('refuses an artifact over the upload cap without downloading it', async () => {
    saved = configured('acme/huge-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(2, '2026-11-06T10:00:00Z', { size_in_bytes: 60 * 1024 * 1024 })];
    await expect(getDbtManifest(ORG)).rejects.toThrow(ManifestTooLargeError);
    expect(requested()).not.toContain('https://api.github.com/repos/x/y/actions/artifacts/2/zip');
  });

  it('stops downloading an artifact whose body passes the upload cap, whatever the listing says', async () => {
    saved = configured('acme/understated-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(2, '2026-11-06T10:00:00Z')];
    storage = () => new Response(megabytes(51));
    await expect(getDbtManifest(ORG)).rejects.toThrow(ManifestTooLargeError);
  });

  it('stops reading a manifestPath file once it passes the manifest cap', async () => {
    saved = configured('acme/huge-path-dbt', '    manifestPath: target/manifest.json\n');
    let cancelled = false;
    fetchMock.mockImplementationOnce(async () => new Response(megabytes(65, () => (cancelled = true))));
    await expect(getDbtManifest(ORG)).rejects.toThrow(ManifestTooLargeError);
    expect(cancelled).toBe(true);
  });

  it('fails a manifestPath read that hangs once its timeout fires', async () => {
    saved = configured('acme/hung-path-dbt', '    manifestPath: target/manifest.json\n');
    const { sent, fire } = hangOn('/contents/');
    const read = getDbtManifest(ORG);
    await sent;
    fire();
    await expect(read).rejects.toThrow('The operation timed out.');
  });

  it('reads the manifest again after a read timed out', async () => {
    saved = configured('acme/hung-retry-dbt', '    manifestPath: target/manifest.json\n');
    const { sent, fire } = hangOn('/contents/');
    const read = getDbtManifest(ORG);
    await sent;
    fire();
    await read.catch(() => {});
    // The retry gets real, unfired timeouts.
    vi.mocked(AbortSignal.timeout).mockRestore();
    await expect(getDbtManifest(ORG)).resolves.toMatchObject({ source: 'acme/hung-retry-dbt:target/manifest.json' });
  });

  it('fails an artifact listing that hangs once its timeout fires', async () => {
    saved = configured('acme/hung-list-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(2, '2026-11-06T10:00:00Z')];
    const { sent, fire } = hangOn('/actions/artifacts?');
    const read = getDbtManifest(ORG);
    await sent;
    fire();
    await expect(read).rejects.toThrow('The operation timed out.');
  });

  it('fails a repository lookup that hangs once its timeout fires', async () => {
    saved = configured('acme/hung-repo-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(2, '2026-11-06T10:00:00Z')];
    const { sent, fire } = hangOn((url) => url.endsWith('/repos/acme/hung-repo-dbt'));
    const read = getDbtManifest(ORG);
    await sent;
    fire();
    await expect(read).rejects.toThrow('The operation timed out.');
  });

  it('fails an artifact redirect request that hangs once its timeout fires', async () => {
    saved = configured('acme/hung-redirect-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(2, '2026-11-06T10:00:00Z')];
    const { sent, fire } = hangOn('/actions/artifacts/2/zip');
    const read = getDbtManifest(ORG);
    await sent;
    fire();
    await expect(read).rejects.toThrow('The operation timed out.');
  });

  it('fails an artifact download from storage that hangs once its timeout fires', async () => {
    saved = configured('acme/hung-storage-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(2, '2026-11-06T10:00:00Z')];
    const { sent, fire } = hangOn(STORAGE);
    const read = getDbtManifest(ORG);
    await sent;
    fire();
    await expect(read).rejects.toThrow('The operation timed out.');
  });

  it('fails a manifestPath read whose GitHub App token lookup hangs once its timeout fires', async () => {
    vi.stubEnv('DBT_APP_KEY', Buffer.from(appKeyPem()).toString('base64'));
    saved = configured('hungapp/dbt', '    appId: 1\n    privateKeyRef: env:DBT_APP_KEY\n    manifestPath: target/manifest.json\n');
    // The installation lookup is sent without a signal: only the timeout around the token step ends it.
    const { sent, fire } = hangOn('/repos/hungapp/dbt/installation');
    const read = getDbtManifest(ORG);
    await sent;
    fire();
    await expect(read).rejects.toThrow('The operation timed out.');
  });

  it('fails an artifact read whose GitHub App token lookup hangs once its timeout fires', async () => {
    vi.stubEnv('DBT_APP_KEY', Buffer.from(appKeyPem()).toString('base64'));
    // Its own owner: the installation id is cached per app and owner.
    saved = configured('hungartifactapp/dbt', '    appId: 1\n    privateKeyRef: env:DBT_APP_KEY\n    manifestArtifact: dbt-prod-manifest\n');
    artifacts = [artifact(2, '2026-11-06T10:00:00Z')];
    const { sent, fire } = hangOn('/repos/hungartifactapp/dbt/installation');
    const read = getDbtManifest(ORG);
    await sent;
    fire();
    await expect(read).rejects.toThrow('The operation timed out.');
  });

  it('is an error, before any request, when no manifest source is configured', async () => {
    saved = configured('acme/no-source-dbt', '');
    await expect(getDbtManifest(ORG)).rejects.toThrow('No dbt manifest is configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['ci/../../../installation/repositories', 'target/./manifest.json', 'target//manifest.json'])(
    'refuses the manifestPath %s, which could leave the repo, without calling GitHub',
    async (manifestPath) => {
      saved = configured('acme/climb-dbt', `    manifestPath: ${manifestPath}\n`);
      await expect(getDbtManifest(ORG)).rejects.toThrow('Invalid path');
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('serves the parsed manifest from cache for 15 minutes, then reads it again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-07T12:00:00Z'));
    saved = configured('acme/cached-dbt', '    manifestPath: target/manifest.json\n');
    const first = await getDbtManifest(ORG);
    vi.setSystemTime(new Date('2026-11-07T12:14:59Z'));
    expect(await getDbtManifest(ORG)).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-11-07T12:15:00Z'));
    await getDbtManifest(ORG);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not serve one org's cached manifest to another org", async () => {
    saved = configured('acme/shared-dbt', '    manifestPath: target/manifest.json\n');
    await getDbtManifest(ORG);
    // Another org with the same saved dbt section: its env: token ref is refused, so only a cache hit could answer.
    await expect(getDbtManifest('00000000-0000-0000-0000-0000000000b2')).rejects.toThrow('env:GITHUB_PERSONAL_ACCESS_TOKEN');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failed read', async () => {
    saved = configured('acme/flaky-dbt', '    manifestPath: target/manifest.json\n');
    fetchMock.mockResolvedValueOnce(new Response('boom', { status: 502 }));
    await expect(getDbtManifest(ORG)).rejects.toThrow('GitHub API error 502');
    await expect(getDbtManifest(ORG)).resolves.toMatchObject({ source: 'acme/flaky-dbt:target/manifest.json' });
  });
});

describe('the manifest reads and MAX_RESPONSE_BYTES', () => {
  it('fails an artifact listing over it rather than reading it whole', async () => {
    saved = configured('acme/huge-listing-dbt', '    manifestArtifact: dbt-prod-manifest\n');
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => (url.includes('/actions/artifacts?') ? new Response(megabytes(MAX_RESPONSE_BYTES / (1024 * 1024) + 1)) : route(url, init)));
    await expect(getDbtManifest(ORG)).rejects.toThrow(`The body is over ${MAX_RESPONSE_BYTES} bytes`);
  });

  it('still reads a manifestPath file past it, up to the manifest cap', async () => {
    saved = configured('acme/large-path-dbt', '    manifestPath: target/manifest.json\n');
    // The manifest, then 17 MB of trailing whitespace: still valid JSON.
    const head = new TextEncoder().encode(MANIFEST);
    const blank = new Uint8Array(1024 * 1024).fill(0x20);
    let left = MAX_RESPONSE_BYTES / blank.length + 1;
    const body = new ReadableStream<Uint8Array>({
      start: (c) => c.enqueue(head),
      pull: (c) => (left-- > 0 ? c.enqueue(blank) : c.close()),
    });
    fetchMock.mockImplementationOnce(async () => new Response(body));
    const { manifest } = await getDbtManifest(ORG);
    expect(manifest.models.some((m) => m.name === 'fct_orders')).toBe(true);
  });
});
