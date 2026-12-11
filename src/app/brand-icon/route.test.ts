import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BRAND_ICON_PATH, BRAND_LOGO_PATH, DEFAULT_FAVICON_SVG } from '@/lib/org-config/branding';

let faviconUrl: string | null = null;
let logoUrl: string | null = null;
const getBranding = vi.fn(async (_orgId: string) => ({ faviconUrl, logoUrl }));
vi.mock('@/lib/org-config/get-branding', () => ({ getBranding }));

const OTHER_ORG = '00000000-0000-0000-0000-0000000000b2';
let user: { id: string; actingOrgId?: string } | null = null;
// The org resolveOrgId says the user acts in.
let actingIn = '00000000-0000-0000-0000-000000000001';
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => user }));
const resolveOrgId = vi.fn(async () => actingIn);
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId }));

type Asset = { contentType: string; sha256: string; content: Buffer };
let assets: Partial<Record<'logo' | 'favicon', Asset>> = {};
const getLatestBrandAsset = vi.fn(async (_orgId: string, kind: 'logo' | 'favicon') => assets[kind] ?? null);
vi.mock('@/lib/org-config/brand-assets-store', () => ({ getLatestBrandAsset }));

const { GET } = await import('./route');

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const ICO_BYTES = Buffer.from([0, 0, 1, 0, 1, 0]);

function get(path = BRAND_ICON_PATH, headers: Record<string, string> = {}) {
  return GET(new Request(`https://insights.acme.com${path}`, { headers }));
}

describe('GET /brand-icon', () => {
  beforeEach(() => {
    faviconUrl = null;
    logoUrl = null;
    assets = {};
    getLatestBrandAsset.mockClear();
    getBranding.mockClear();
    resolveOrgId.mockClear();
    user = null;
    actingIn = '00000000-0000-0000-0000-000000000001';
    vi.unstubAllEnvs();
  });

  it('serves the default mark when no favicon is configured', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(await res.text()).toBe(DEFAULT_FAVICON_SVG);
    expect(getLatestBrandAsset).not.toHaveBeenCalled();
  });

  it("redirects to the org's favicon", async () => {
    faviconUrl = 'https://cdn.acme.com/favicon.png';
    const res = await get();
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('https://cdn.acme.com/favicon.png');
  });

  it('serves the uploaded favicon with its type, ETag, caching and nosniff', async () => {
    faviconUrl = BRAND_ICON_PATH;
    assets.favicon = { contentType: 'image/x-icon', sha256: 'abc123', content: ICO_BYTES };
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/x-icon');
    expect(res.headers.get('ETag')).toBe('"abc123"');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Length')).toBe(String(ICO_BYTES.byteLength));
    expect(Buffer.from(await res.arrayBuffer())).toEqual(ICO_BYTES);
  });

  it.each(['"abc123"', 'W/"abc123"', '"old", "abc123"', '*'])('answers If-None-Match %s with 304', async (tag) => {
    faviconUrl = BRAND_ICON_PATH;
    assets.favicon = { contentType: 'image/png', sha256: 'abc123', content: PNG_BYTES };
    const res = await get(BRAND_ICON_PATH, { 'If-None-Match': tag });
    expect(res.status).toBe(304);
    expect(res.headers.get('ETag')).toBe('"abc123"');
    expect(await res.text()).toBe('');
  });

  it('sends the image for a stale ETag', async () => {
    faviconUrl = BRAND_ICON_PATH;
    assets.favicon = { contentType: 'image/png', sha256: 'abc123', content: PNG_BYTES };
    expect((await get(BRAND_ICON_PATH, { 'If-None-Match': '"old"' })).status).toBe(200);
  });

  it('falls back to the default mark when the config names an upload that is missing', async () => {
    faviconUrl = BRAND_ICON_PATH;
    const res = await get();
    expect(res.headers.get('Content-Type')).toBe('image/svg+xml');
  });

  it('serves the uploaded logo only while the config uses it', async () => {
    assets.logo = { contentType: 'image/webp', sha256: 'l0g0', content: PNG_BYTES };
    expect((await get(BRAND_LOGO_PATH)).status).toBe(404);
    logoUrl = 'https://cdn.acme.com/logo.png';
    expect((await get(BRAND_LOGO_PATH)).status).toBe(404);

    logoUrl = BRAND_LOGO_PATH;
    const res = await get(BRAND_LOGO_PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(res.headers.get('ETag')).toBe('"l0g0"');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('404s an unknown asset and a configured logo that was never uploaded', async () => {
    expect((await get('/brand-icon?asset=other')).status).toBe(404);
    logoUrl = BRAND_LOGO_PATH;
    expect((await get(BRAND_LOGO_PATH)).status).toBe(404);
  });

  describe("another org's (?org=)", () => {
    beforeEach(() => {
      vi.stubEnv('MULTI_TENANT', 'true');
      user = { id: 'p-1' };
      actingIn = OTHER_ORG;
    });

    it("serves its uploaded favicon to a user acting in it, from that org and never from a shared cache", async () => {
      faviconUrl = BRAND_ICON_PATH;
      assets.favicon = { contentType: 'image/png', sha256: 'f4v', content: PNG_BYTES };
      const res = await get(`${BRAND_ICON_PATH}?org=${OTHER_ORG}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-cache');
      expect(getBranding).toHaveBeenCalledWith(OTHER_ORG);
      expect(getLatestBrandAsset).toHaveBeenCalledWith(OTHER_ORG, 'favicon');
      expect(resolveOrgId).toHaveBeenCalledWith({ id: 'p-1' });
    });

    it('serves its uploaded logo to a user acting in it', async () => {
      logoUrl = BRAND_LOGO_PATH;
      assets.logo = { contentType: 'image/webp', sha256: 'l0g0', content: PNG_BYTES };
      const res = await get(`${BRAND_LOGO_PATH}&org=${OTHER_ORG}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('private, no-cache');
      expect(getLatestBrandAsset).toHaveBeenCalledWith(OTHER_ORG, 'logo');
    });

    it('serves its default mark and favicon redirect privately too', async () => {
      expect((await get(`${BRAND_ICON_PATH}?org=${OTHER_ORG}`)).headers.get('Cache-Control')).toBe('private, no-cache');
      faviconUrl = 'https://cdn.acme.com/favicon.png';
      const res = await get(`${BRAND_ICON_PATH}?org=${OTHER_ORG}`);
      expect(res.status).toBe(302);
      expect(res.headers.get('Cache-Control')).toBe('private, no-cache');
    });

    it.each([
      ['a user acting in another org (a non-member, or one who switched away)', () => { actingIn = '00000000-0000-0000-0000-000000000001'; }],
      ["an impersonating admin asking for the target's other org", () => { user = { id: 'target', actingOrgId: '00000000-0000-0000-0000-000000000001' }; actingIn = '00000000-0000-0000-0000-000000000001'; }],
      ['a signed-out request', () => { user = null; }],
      ['a single-tenant install', () => { vi.stubEnv('MULTI_TENANT', ''); }],
    ])('404s for %s, without reading the org', async (_case, arrange) => {
      arrange();
      faviconUrl = BRAND_ICON_PATH;
      logoUrl = BRAND_LOGO_PATH;
      assets.favicon = { contentType: 'image/png', sha256: 'f4v', content: PNG_BYTES };
      assets.logo = { contentType: 'image/png', sha256: 'l0g0', content: PNG_BYTES };
      expect((await get(`${BRAND_ICON_PATH}?org=${OTHER_ORG}`)).status).toBe(404);
      expect((await get(`${BRAND_LOGO_PATH}&org=${OTHER_ORG}`)).status).toBe(404);
      expect(getBranding).not.toHaveBeenCalled();
      expect(getLatestBrandAsset).not.toHaveBeenCalled();
    });

    it('404s a malformed org id without a lookup', async () => {
      expect((await get(`${BRAND_ICON_PATH}?org=not-a-uuid`)).status).toBe(404);
      expect(resolveOrgId).not.toHaveBeenCalled();
      expect(getBranding).not.toHaveBeenCalled();
    });

    it("treats the deployment's own id as no ?org=: public, no session needed", async () => {
      user = null;
      const res = await get(`${BRAND_ICON_PATH}?org=00000000-0000-0000-0000-000000000001`);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('public, max-age=300');
    });
  });

  it("serves the deployment's icon without a session or an org lookup", async () => {
    vi.stubEnv('MULTI_TENANT', 'true');
    expect((await get()).status).toBe(200);
    expect(resolveOrgId).not.toHaveBeenCalled();
    expect(getBranding).toHaveBeenCalledWith('00000000-0000-0000-0000-000000000001');
  });

  it.each([BRAND_ICON_PATH, BRAND_LOGO_PATH])('%s is reachable without a session', async (path) => {
    const { NextRequest } = await import('next/server');
    const { proxy } = await import('@/proxy');
    const res = proxy(new NextRequest(`https://insights.acme.com${path}`));
    expect(res.headers.get('location')).toBeNull();
  });
});
