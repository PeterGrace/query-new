import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as authorizationServer } from './route';
import { GET as protectedResource } from '../oauth-protected-resource/[[...resource]]/route';

/** The OAuth discovery documents: built from the trusted origin, never from a forged Host. */

beforeEach(() => {
  vi.stubEnv('APP_URL', 'https://q.example');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const get = (path: string, host = 'q.example') => new Request(`https://${host}${path}`, { headers: { host } });
const params = (resource?: string[]) => ({ params: Promise.resolve({ resource }) });

describe('OAuth discovery', () => {
  it('describes /mcp and its authorization server', async () => {
    for (const resource of [undefined, ['mcp']]) {
      const res = await protectedResource(get('/.well-known/oauth-protected-resource/mcp'), params(resource));
      expect(await res.json()).toEqual({ resource: 'https://q.example/mcp', authorization_servers: ['https://q.example'], bearer_methods_supported: ['header'] });
    }
    expect((await protectedResource(get('/.well-known/oauth-protected-resource/other'), params(['other']))).status).toBe(404);
  });

  it('describes the authorization server: S256, public clients, its endpoints', async () => {
    const body = await (await authorizationServer(get('/.well-known/oauth-authorization-server'))).json();
    expect(body).toMatchObject({
      issuer: 'https://q.example',
      authorization_endpoint: 'https://q.example/oauth/authorize',
      token_endpoint: 'https://q.example/api/oauth/token',
      registration_endpoint: 'https://q.example/api/oauth/register',
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    });
  });

  it('ignores a Host it does not serve', async () => {
    const body = await (await authorizationServer(get('/.well-known/oauth-authorization-server', 'evil.example'))).json();
    expect(body.issuer).toBe('https://q.example');
    expect(body.token_endpoint).toBe('https://q.example/api/oauth/token');
  });
});
