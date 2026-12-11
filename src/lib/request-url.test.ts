import { describe, expect, it, vi, beforeEach } from 'vitest';

const headerStore = { map: new Map<string, string>() };

vi.mock('next/headers', () => ({
  headers: async () => ({
    get: (k: string) => headerStore.map.get(k.toLowerCase()) ?? null,
  }),
}));

vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://app.example.com' }));

const { getRequestAppUrl, getRequestAppUrlFrom, getTrustedRequestAppUrlFrom, trustedAppUrl } = await import('@/lib/request-url');

function setHeaders(h: Record<string, string>) {
  headerStore.map = new Map(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
}

describe('getRequestAppUrl', () => {
  beforeEach(() => setHeaders({}));

  it('uses the preview host it was served on', async () => {
    setHeaders({ host: 'pr-183.preview.example.com', 'x-forwarded-proto': 'https' });
    expect(await getRequestAppUrl()).toBe('https://pr-183.preview.example.com');
  });

  it('prefers x-forwarded-host over host', async () => {
    setHeaders({
      host: 'query-new.query-new.svc.cluster.local',
      'x-forwarded-host': 'pr-183.preview.example.com',
      'x-forwarded-proto': 'https',
    });
    expect(await getRequestAppUrl()).toBe('https://pr-183.preview.example.com');
  });

  it('takes the first entry of a comma-separated proxy chain', async () => {
    setHeaders({
      'x-forwarded-host': 'pr-183.preview.example.com, inner.svc',
      'x-forwarded-proto': 'https, http',
    });
    expect(await getRequestAppUrl()).toBe('https://pr-183.preview.example.com');
  });

  it('defaults localhost to http', async () => {
    setHeaders({ host: 'localhost:3000' });
    expect(await getRequestAppUrl()).toBe('http://localhost:3000');
  });

  it('defaults a real host to https when no proto header', async () => {
    setHeaders({ host: 'pr-183.preview.example.com' });
    expect(await getRequestAppUrl()).toBe('https://pr-183.preview.example.com');
  });

  it('falls back to getAppUrl with no host headers', async () => {
    setHeaders({});
    expect(await getRequestAppUrl()).toBe('https://app.example.com');
  });
});

describe('getRequestAppUrlFrom', () => {
  const from = (h: Record<string, string>) =>
    getRequestAppUrlFrom(new Request('https://ignored.example/mcp', { headers: h }));

  it('uses the preview host the request arrived on', () => {
    expect(from({ host: 'pr-183.preview.example.com', 'x-forwarded-proto': 'https' })).toBe(
      'https://pr-183.preview.example.com',
    );
  });

  it('prefers x-forwarded-host and the first proxy-chain entry', () => {
    expect(
      from({
        host: 'query-new.query-new.svc.cluster.local',
        'x-forwarded-host': 'pr-183.preview.example.com, inner.svc',
        'x-forwarded-proto': 'https, http',
      }),
    ).toBe('https://pr-183.preview.example.com');
  });

  it('defaults localhost to http', () => {
    expect(from({ host: 'localhost:3000' })).toBe('http://localhost:3000');
  });

  // fetch() always synthesizes a Host header, so this is the belt-and-braces
  // path rather than something a real request reaches.
  it('falls back to getAppUrl when no host header is present', () => {
    const req = { headers: { get: () => null } } as unknown as Request;
    expect(getRequestAppUrlFrom(req)).toBe('https://app.example.com');
  });
});

describe('getTrustedRequestAppUrlFrom', () => {
  const from = (h: Record<string, string>) =>
    getTrustedRequestAppUrlFrom(new Request('https://ignored.example/api', { headers: h }));
  beforeEach(() => vi.unstubAllEnvs());

  it('keeps APP_URL\'s own host', () => {
    expect(from({ host: 'app.example.com' })).toBe('https://app.example.com');
  });

  it('keeps a host TRUSTED_APP_HOSTS names, by wildcard or exactly', () => {
    vi.stubEnv('TRUSTED_APP_HOSTS', '*.preview.example.com, localhost:3000');
    expect(from({ 'x-forwarded-host': 'pr-183.preview.example.com' })).toBe('https://pr-183.preview.example.com');
    expect(from({ host: 'localhost:3000' })).toBe('http://localhost:3000');
  });

  it('replaces a forged or unknown host with getAppUrl', () => {
    vi.stubEnv('TRUSTED_APP_HOSTS', '*.preview.example.com');
    expect(from({ 'x-forwarded-host': 'evil.example' })).toBe('https://app.example.com');
    // The wildcard needs the dot: a lookalike domain is not a subdomain.
    expect(from({ 'x-forwarded-host': 'evilpreview.example.com' })).toBe('https://app.example.com');
    expect(from({ 'x-forwarded-host': 'preview.example.com.evil.example' })).toBe('https://app.example.com');
  });

  it('refuses a trusted host with anything appended, and an odd scheme', () => {
    vi.stubEnv('TRUSTED_APP_HOSTS', '*.preview.example.com');
    const prod = 'https://app.example.com';
    // A Slack link is <url|text>: a delimiter in the host would rewrite the link.
    expect(from({ 'x-forwarded-host': 'pr-1.preview.example.com/|Open> <https://evil.example' })).toBe(prod);
    expect(from({ 'x-forwarded-host': 'evil.example@pr-1.preview.example.com' })).toBe(prod);
    expect(from({ 'x-forwarded-host': 'pr-1.preview.example.com', 'x-forwarded-proto': 'javascript' })).toBe(prod);
    expect(from({ 'x-forwarded-host': 'PR-1.preview.example.com:443' })).toBe('https://pr-1.preview.example.com');
  });

  it('trusts nothing extra without TRUSTED_APP_HOSTS', () => {
    expect(from({ host: 'pr-183.preview.example.com' })).toBe('https://app.example.com');
  });
});

describe('trustedAppUrl', () => {
  beforeEach(() => vi.unstubAllEnvs());
  const prod = 'https://app.example.com';

  it('keeps a base URL on a host we serve, as its origin', () => {
    vi.stubEnv('TRUSTED_APP_HOSTS', '*.preview.example.com');
    expect(trustedAppUrl('https://pr-183.preview.example.com')).toBe('https://pr-183.preview.example.com');
    expect(trustedAppUrl(prod)).toBe(prod);
  });

  it('replaces one a forged Host made with getAppUrl', () => {
    vi.stubEnv('TRUSTED_APP_HOSTS', '*.preview.example.com');
    expect(trustedAppUrl(getRequestAppUrlFrom(new Request('https://ignored.example/', { headers: { 'x-forwarded-host': 'evil.example' } })))).toBe(prod);
    expect(trustedAppUrl('javascript://pr-1.preview.example.com')).toBe(prod);
    expect(trustedAppUrl('not a url')).toBe(prod);
  });
});
