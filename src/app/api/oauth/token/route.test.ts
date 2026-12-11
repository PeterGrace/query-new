import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** POST /api/oauth/token and /api/oauth/revoke: client checks and error shapes; the grants themselves are mocked. */

const grants = vi.hoisted(() => ({
  exchangeAuthorizationCode: vi.fn(async (_input: unknown) => ({ access_token: 'query_A', token_type: 'Bearer', expires_in: 3600, refresh_token: 'query_rt_R' })),
  refreshGrant: vi.fn(async (_input: unknown) => ({ access_token: 'query_B', token_type: 'Bearer', expires_in: 3600, refresh_token: 'query_rt_S' })),
  revokeOAuthToken: vi.fn(async (_raw: string, _clientId: string) => {}),
}));
vi.mock('@/lib/mcp-server/oauth/grants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mcp-server/oauth/grants')>()),
  ...grants,
}));

const { POST: token } = await import('./route');
const { POST: revoke } = await import('../revoke/route');
const { issueClientId } = await import('@/lib/mcp-server/oauth/clients');
const { OAuthGrantError } = await import('@/lib/mcp-server/oauth/grants');

const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
let clientId = '';

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', 'test-secret');
  vi.stubEnv('APP_URL', 'https://q.example');
  clientId = issueClientId({ name: 'Claude', redirectUris: [CALLBACK] });
  Object.values(grants).forEach((fn) => fn.mockClear());
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const form = (url: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', host: 'q.example', ...headers },
    body: new URLSearchParams(fields).toString(),
  });
const tokenRequest = (fields: Record<string, string>, headers?: Record<string, string>) => form('https://q.example/api/oauth/token', fields, headers);

describe('POST /api/oauth/token', () => {
  it('exchanges a code, defaulting redirect_uri to the one registered', async () => {
    const res = await token(tokenRequest({ grant_type: 'authorization_code', client_id: clientId, code: 'c', code_verifier: 'v' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ access_token: 'query_A', token_type: 'Bearer' });
    expect(grants.exchangeAuthorizationCode).toHaveBeenCalledWith({ code: 'c', clientId, redirectUri: CALLBACK, codeVerifier: 'v' });
  });

  it('takes the client_id from HTTP Basic with an empty secret', async () => {
    const basic = Buffer.from(`${encodeURIComponent(clientId)}:`).toString('base64');
    const res = await token(tokenRequest({ grant_type: 'refresh_token', refresh_token: 'query_rt_R' }, { authorization: `Basic ${basic}` }));
    expect(res.status).toBe(200);
    expect(grants.refreshGrant).toHaveBeenCalledWith({ refreshToken: 'query_rt_R', clientId });
  });

  it("refreshes with a client_id it can no longer verify: the grant is bound to the id's hash (AUTH_SECRET rotation)", async () => {
    vi.stubEnv('AUTH_SECRET', 'rotated');
    const res = await token(tokenRequest({ grant_type: 'refresh_token', client_id: clientId, refresh_token: 'query_rt_R' }));
    expect(res.status).toBe(200);
    expect(grants.refreshGrant).toHaveBeenCalledWith({ refreshToken: 'query_rt_R', clientId });
  });

  it('refuses a client_id sent two ways that disagree', async () => {
    const basic = Buffer.from('someone-else:').toString('base64');
    const res = await token(tokenRequest({ grant_type: 'refresh_token', client_id: clientId, refresh_token: 'query_rt_R' }, { authorization: `Basic ${basic}` }));
    expect(res.status).toBe(401);
    expect(grants.refreshGrant).not.toHaveBeenCalled();
  });

  it.each([
    [{ grant_type: 'authorization_code', code: 'c' }, 401, 'invalid_client'],
    [{ grant_type: 'refresh_token', refresh_token: 'query_rt_R' }, 401, 'invalid_client'],
    [{ grant_type: 'authorization_code', client_id: 'qnc1.forged.sig', code: 'c' }, 401, 'invalid_client'],
    [{ grant_type: 'client_credentials', client_id: '<client>' }, 400, 'unsupported_grant_type'],
    [{ grant_type: 'authorization_code', client_id: '<client>', code: 'c', resource: 'https://other.example/mcp' }, 400, 'invalid_target'],
  ])('refuses %j with %i %s', async (fields, status, error) => {
    const body = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v === '<client>' ? clientId : v]));
    const res = await token(tokenRequest(body));
    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(error);
    expect(grants.exchangeAuthorizationCode).not.toHaveBeenCalled();
  });

  it('accepts its own resource', async () => {
    const res = await token(tokenRequest({ grant_type: 'authorization_code', client_id: clientId, code: 'c', resource: 'https://q.example/mcp' }));
    expect(res.status).toBe(200);
  });

  it('refuses a JSON body', async () => {
    const res = await token(new Request('https://q.example/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_request');
  });

  it("answers a grant's failure as invalid_grant, and anything else without its message", async () => {
    grants.exchangeAuthorizationCode.mockRejectedValueOnce(new OAuthGrantError('invalid_grant', 'used'));
    const bad = await token(tokenRequest({ grant_type: 'authorization_code', client_id: clientId, code: 'c' }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'invalid_grant', error_description: 'used' });

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    grants.refreshGrant.mockRejectedValueOnce(new Error('insert into api_tokens ... query_SECRET'));
    const broken = await token(tokenRequest({ grant_type: 'refresh_token', client_id: clientId, refresh_token: 'query_rt_R' }));
    expect(broken.status).toBe(500);
    expect(JSON.stringify(await broken.json())).not.toContain('SECRET');
    expect(JSON.stringify(error.mock.calls)).not.toContain('SECRET');
    error.mockRestore();
  });
});

describe('POST /api/oauth/revoke', () => {
  const revokeRequest = (fields: Record<string, string>) => form('https://q.example/api/oauth/revoke', fields);

  it("revokes the client's token, answering 200 either way", async () => {
    const res = await revoke(revokeRequest({ token: 'query_rt_R', client_id: clientId }));
    expect(res.status).toBe(200);
    expect(grants.revokeOAuthToken).toHaveBeenCalledWith('query_rt_R', clientId);
  });

  it('refuses a missing client or token', async () => {
    expect((await revoke(revokeRequest({ token: 't' }))).status).toBe(401);
    expect((await revoke(revokeRequest({ client_id: clientId }))).status).toBe(400);
    expect(grants.revokeOAuthToken).not.toHaveBeenCalled();
  });
});
