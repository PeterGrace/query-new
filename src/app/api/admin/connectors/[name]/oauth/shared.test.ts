import { afterEach, describe, expect, it, vi } from 'vitest';
import { backToConnectors, oauthRedirectUri } from './shared';

const CALLBACK = '/api/admin/connectors/bolt/oauth/callback';

describe('oauthRedirectUri', () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is the start page's own origin, so a preview's callback comes back to the preview", () => {
    vi.stubEnv('APP_URL', '');
    const request = new Request('http://internal:3000/api/admin/connectors/bolt/oauth/start', {
      method: 'POST',
      headers: { origin: 'https://pr-789.preview.example.com', host: 'pr-789.preview.example.com', 'x-forwarded-proto': 'https' },
    });
    expect(oauthRedirectUri(request)).toBe(`https://pr-789.preview.example.com${CALLBACK}`);
  });

  it('falls back to the trusted app URL without an Origin, never the Host header', () => {
    vi.stubEnv('APP_URL', 'https://query.example');
    const request = new Request('http://internal:3000/x', { method: 'POST', headers: { host: 'evil.example' } });
    expect(oauthRedirectUri(request)).toBe(`https://query.example${CALLBACK}`);
  });

  it('ignores an Origin other than the host the request arrived on', () => {
    vi.stubEnv('APP_URL', 'https://query.example');
    const request = new Request('http://internal:3000/x', { method: 'POST', headers: { origin: 'https://evil.example', host: 'pr-1.preview.example.com', 'x-forwarded-proto': 'https' } });
    expect(oauthRedirectUri(request)).toBe(`https://query.example${CALLBACK}`);
  });

  it('takes http only on a loopback host', () => {
    vi.stubEnv('APP_URL', 'https://query.example');
    const local = new Request('http://localhost:3000/x', { method: 'POST', headers: { origin: 'http://localhost:3000', host: 'localhost:3000' } });
    expect(oauthRedirectUri(local)).toBe(`http://localhost:3000${CALLBACK}`);
    const plain = new Request('http://pr.example/x', { method: 'POST', headers: { origin: 'http://pr.example', host: 'pr.example' } });
    expect(oauthRedirectUri(plain)).toBe(`https://query.example${CALLBACK}`);
  });

  it('ignores an Origin that is not a bare origin', () => {
    vi.stubEnv('APP_URL', 'https://query.example');
    const request = new Request('http://internal:3000/x', { method: 'POST', headers: { origin: 'https://evil.example/path' } });
    expect(oauthRedirectUri(request)).toBe(`https://query.example${CALLBACK}`);
  });
});

describe('backToConnectors', () => {
  it('redirects relatively, with the outcome code', () => {
    const res = backToConnectors({ bolt: 'connected', tools: '13' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/settings/admin/connectors?bolt=connected&tools=13');
  });
});
