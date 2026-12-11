import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authorizationRedirect, parseAuthorizeRequest } from './authorize-request';
import { issueClientId } from './clients';

/** The authorization request: every error is shown on the page, never redirected to the client (RFC 9700 §4.11.2). */

const ISSUER = 'https://q.example';
const RESOURCE = 'https://q.example/mcp';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', 'test-secret');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function request(overrides: Record<string, string | null> = {}, redirectUris = [CALLBACK]) {
  const params: Record<string, string | null> = {
    client_id: issueClientId({ name: 'Claude', redirectUris }),
    redirect_uri: CALLBACK,
    response_type: 'code',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    state: 'xyz',
    resource: RESOURCE,
    ...overrides,
  };
  return parseAuthorizeRequest((k) => params[k] ?? null, RESOURCE);
}

describe('parseAuthorizeRequest', () => {
  it('accepts a well-formed request', () => {
    const parsed = request();
    expect(parsed.ok && parsed.request).toMatchObject({ client: { name: 'Claude' }, redirectUri: CALLBACK, state: 'xyz', codeChallenge: CHALLENGE });
  });

  it('takes the one registered redirect URI when none is sent, and a trailing slash on resource', () => {
    expect(request({ redirect_uri: null }).ok).toBe(true);
    expect(request({ resource: `${RESOURCE}/` }).ok).toBe(true);
    expect(request({ resource: null }).ok).toBe(true);
  });

  it('lets a loopback redirect URI change port, and nothing else', () => {
    const loopback = ['http://localhost:4999/callback'];
    const ok = request({ redirect_uri: 'http://localhost:61234/callback' }, loopback);
    expect(ok.ok && ok.request.redirectUri).toBe('http://localhost:61234/callback');
    for (const uri of ['http://localhost:61234/other', 'http://127.0.0.1:4999/callback', 'https://localhost:4999/callback']) {
      expect(request({ redirect_uri: uri }, loopback).ok).toBe(false);
    }
  });

  it.each([
    [{ client_id: 'forged' }],
    [{ client_id: null }],
    [{ redirect_uri: 'https://evil.example/cb' }],
    [{ redirect_uri: `${CALLBACK}/` }],
    [{ response_type: 'token' }],
    [{ response_type: null }],
    [{ code_challenge_method: 'plain' }],
    [{ code_challenge_method: null }],
    [{ code_challenge: 'short' }],
    [{ resource: 'https://other.example/mcp' }],
    [{ state: 's'.repeat(3000) }],
  ])('shows, never redirects, an error for %j', (overrides) => {
    const parsed = request(overrides);
    expect(parsed.ok).toBe(false);
    expect(parsed).toEqual({ ok: false, show: expect.any(String) });
  });

  it('shows an error when several URIs are registered and none is sent', () => {
    expect(request({ redirect_uri: null }, [CALLBACK, 'http://localhost:1234/cb']).ok).toBe(false);
  });
});

describe('authorizationRedirect', () => {
  it("keeps the registered URI's own query and skips empty values", () => {
    expect(authorizationRedirect('https://a.example/cb?x=1', { code: 'c', state: null, iss: ISSUER })).toBe(
      'https://a.example/cb?x=1&code=c&iss=https%3A%2F%2Fq.example',
    );
  });
});
