import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_BRANDING } from '@/lib/org-config/branding';

// The User-Agent names the org's product; keep the DB out of these tests.
vi.mock('@/lib/org-config/get-branding', () => ({ getBranding: async () => DEFAULT_BRANDING }));

const { executeFetchUrl } = await import('./web');

/**
 * fetch_url runs server-side on a URL the model picks — and the model can be
 * steered by text in fetched pages or warehouse rows. It must refuse anything
 * that lands on an internal address (cluster services, cloud metadata).
 */
async function fetchError(url: string): Promise<string> {
  const result = await executeFetchUrl({ url, extract: 'text' }, 'org-a');
  if (result.type !== 'error') throw new Error(`expected an error for ${url}`);
  return result.error;
}

describe('executeFetchUrl SSRF guard', () => {
  it.each([
    ['loopback', 'http://127.0.0.1/'],
    ['cloud metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['private range', 'http://10.0.0.5/'],
    ['IPv6 loopback', 'http://[::1]/'],
    ['IPv4-mapped IPv6 loopback', 'http://[::ffff:127.0.0.1]/'],
    ['hostname resolving to loopback', 'http://localhost/'],
  ])('refuses %s', async (_label, url) => {
    expect(await fetchError(url)).toMatch(/blocked/i);
  });

  it('refuses non-web ports', async () => {
    expect(await fetchError('https://example.com:8443/')).toMatch(/port/i);
  });

  it('refuses non-http schemes', async () => {
    expect(await fetchError('file:///etc/passwd')).toMatch(/scheme|protocol/i);
  });
});
