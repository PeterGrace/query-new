import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';
import { verifyClientId } from '@/lib/mcp-server/oauth/clients';

/** POST /api/oauth/register: stateless dynamic client registration (RFC 7591). */

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', 'test-secret');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const register = (body: string, headers: Record<string, string> = {}) =>
  POST(new Request('https://q.example/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body }));

describe('POST /api/oauth/register', () => {
  it('returns a client_id that carries the registration, as a public client', async () => {
    const res = await register(JSON.stringify({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'client_secret_post' }));
    expect(res.status).toBe(201);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const body = await res.json();
    expect(body).toMatchObject({ client_name: 'Claude', token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] });
    expect(body.client_secret).toBeUndefined();
    expect(verifyClientId(body.client_id)).toEqual({ name: 'Claude', redirectUris: ['https://claude.ai/api/mcp/auth_callback'] });
  });

  it('refuses bad metadata, non-JSON and oversized bodies', async () => {
    const bad = await register(JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe('invalid_redirect_uri');
    expect((await register('not json')).status).toBe(400);
    expect((await register(JSON.stringify({ redirect_uris: ['https://a.example/cb'], pad: 'x'.repeat(20_000) }))).status).toBe(400);
  });
});
