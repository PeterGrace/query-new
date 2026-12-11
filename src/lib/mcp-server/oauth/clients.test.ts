import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientMetadataError, clientHash, isAllowedRedirectUri, issueClientId, matchesRegisteredRedirectUri, validateClientMetadata, verifyClientId } from './clients';

/** Stateless dynamic client registration: what may register, and that a client_id can't be forged or edited. */

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', 'test-secret');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const CLAUDE = { redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], client_name: 'Claude' };

describe('isAllowedRedirectUri', () => {
  it.each(['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/cb?x=1', 'http://localhost:33418/callback', 'http://127.0.0.1/cb', 'http://[::1]:8080/cb'])(
    'allows %s',
    (uri) => {
      expect(isAllowedRedirectUri(uri)).toBe(true);
    },
  );

  it.each([
    'http://claude.ai/cb',
    'http://localhost.evil.com/cb',
    'https://claude.ai/cb#frag',
    'https://user:pass@claude.ai/cb',
    'javascript:alert(1)',
    'cursor://anysphere/cb',
    'data:text/html,hi',
    '/relative',
    `https://claude.ai/${'a'.repeat(600)}`,
  ])('refuses %s', (uri) => {
    expect(isAllowedRedirectUri(uri)).toBe(false);
  });
});

describe('matchesRegisteredRedirectUri', () => {
  it('matches https exactly, and loopback with any port', () => {
    expect(matchesRegisteredRedirectUri('https://claude.ai/cb', ['https://claude.ai/cb'])).toBe(true);
    expect(matchesRegisteredRedirectUri('https://claude.ai:8443/cb', ['https://claude.ai/cb'])).toBe(false);
    expect(matchesRegisteredRedirectUri('http://127.0.0.1:5000/cb?a=1', ['http://127.0.0.1:4000/cb?a=1'])).toBe(true);
    expect(matchesRegisteredRedirectUri('http://127.0.0.1:5000/cb?a=2', ['http://127.0.0.1:4000/cb?a=1'])).toBe(false);
    expect(matchesRegisteredRedirectUri('http://localhost:5000/cb', ['http://127.0.0.1:4000/cb'])).toBe(false);
    expect(matchesRegisteredRedirectUri('http://localhost:5000/cb#x', ['http://localhost:4000/cb'])).toBe(false);
  });
});

describe('validateClientMetadata', () => {
  it('keeps the name and the deduplicated redirect URIs', () => {
    const uri = CLAUDE.redirect_uris[0];
    expect(validateClientMetadata({ ...CLAUDE, redirect_uris: [uri, uri] })).toEqual({ name: 'Claude', redirectUris: [uri] });
  });

  it('names an unnamed client generically, and strips characters that could disguise a name', () => {
    expect(validateClientMetadata({ redirect_uris: CLAUDE.redirect_uris }).name).toBe('MCP client');
    expect(validateClientMetadata({ ...CLAUDE, client_name: 'Cla\u202eude\u0000' }).name).toBe('Claude');
    expect(validateClientMetadata({ ...CLAUDE, client_name: 'x'.repeat(500) }).name).toHaveLength(100);
  });

  it.each([
    [null, 'invalid_client_metadata'],
    [[], 'invalid_client_metadata'],
    [{}, 'invalid_redirect_uri'],
    [{ redirect_uris: [] }, 'invalid_redirect_uri'],
    [{ redirect_uris: 'https://claude.ai/cb' }, 'invalid_client_metadata'],
    [{ redirect_uris: ['http://evil.example/cb'] }, 'invalid_redirect_uri'],
    [{ redirect_uris: Array.from({ length: 6 }, (_, i) => `https://a.example/${i}`) }, 'invalid_redirect_uri'],
    [{ redirect_uris: Array.from({ length: 5 }, (_, i) => `https://a.example/${i}${'p'.repeat(480)}`) }, 'invalid_client_metadata'],
    [{ ...CLAUDE, grant_types: ['client_credentials'] }, 'invalid_client_metadata'],
    [{ ...CLAUDE, grant_types: ['refresh_token'] }, 'invalid_client_metadata'],
    [{ ...CLAUDE, response_types: ['token'] }, 'invalid_client_metadata'],
  ])('refuses %j with %s', (body, error) => {
    expect(() => validateClientMetadata(body)).toThrow(ClientMetadataError);
    try {
      validateClientMetadata(body);
    } catch (err) {
      expect((err as ClientMetadataError).error).toBe(error);
    }
  });
});

describe('client ids', () => {
  const client = { name: 'Claude', redirectUris: ['https://claude.ai/api/mcp/auth_callback'] };

  it('round-trips the registration', () => {
    expect(verifyClientId(issueClientId(client))).toEqual(client);
  });

  it('refuses an edited payload, a foreign signature, and junk', () => {
    const id = issueClientId(client);
    const [, payload, sig] = /^qnc1\.([^.]+)\.([^.]+)$/.exec(id)!;
    const edited = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), r: ['https://evil.example/cb'] }),
    ).toString('base64url');
    expect(verifyClientId(`qnc1.${edited}.${sig}`)).toBeNull();

    vi.stubEnv('AUTH_SECRET', 'another-deployment');
    expect(verifyClientId(id)).toBeNull();

    for (const junk of [null, undefined, '', 'qnc1.', 'qnc1.a.b', 'qnc1.a.b.c', 'Claude']) {
      expect(verifyClientId(junk)).toBeNull();
    }
  });

  it('refuses an id whose signed redirect URIs no longer pass the policy', () => {
    expect(verifyClientId(issueClientId({ name: 'Old', redirectUris: ['http://evil.example/cb'] }))).toBeNull();
  });

  it('refuses to sign or verify without AUTH_SECRET', () => {
    vi.stubEnv('AUTH_SECRET', '');
    expect(() => issueClientId(client)).toThrow(/AUTH_SECRET/);
  });

  it('hashes ids for storage', () => {
    expect(clientHash('qnc1.a.b')).toMatch(/^[0-9a-f]{64}$/);
    expect(clientHash('qnc1.a.b')).not.toBe(clientHash('qnc1.a.c'));
  });
});
