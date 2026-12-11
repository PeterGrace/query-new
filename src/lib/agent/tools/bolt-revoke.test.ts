import type { OAuthClientInformationMixed } from '@modelcontextprotocol/sdk/shared/auth.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOLT_MCP_URL, BoltOAuthProvider, type BoltOAuthState, type BoltStateStore } from './bolt';
import { clearBoltConnection, REVOKE_TIMEOUT_MS, revokeBoltTokens } from './bolt-revoke';

const LOCAL = 'http://localhost:3000/api/admin/connectors/bolt/oauth/callback';
const REFRESH = 'refresh-token-value-1';
const ACCESS = 'access-token-value-1';
const SECRET = 'client-secret-value-1';

function memoryStore(initial: BoltOAuthState = {}): BoltStateStore & { value: () => BoltOAuthState } {
  let state = initial;
  return {
    key: 'memory',
    value: () => state,
    load: async () => state,
    update: async (change) => {
      state = change(state);
      return state;
    },
    clear: async () => {
      state = {};
    },
  };
}

const connection = (client: OAuthClientInformationMixed = { client_id: 'c', token_endpoint_auth_method: 'none' }): BoltOAuthState => ({
  tokens: { access_token: ACCESS, token_type: 'Bearer', refresh_token: REFRESH },
  redirectUri: LOCAL,
  clients: { [LOCAL]: client },
  connectedBy: 'a@x.com',
});

type Sent = { url: string; init: RequestInit; body: URLSearchParams; headers: Headers };

/**
 * Bolt behind the global fetch, so requests go through the real boltFetch:
 * discovery on bolt.new, a revocation endpoint on stackblitz.com (or wherever
 * `revocationEndpoint` says), answered by `revoke`.
 */
function fakeBolt(opts: { revocationEndpoint?: string | null; authMethods?: string[]; revoke?: (sent: Sent) => Promise<Response> } = {}) {
  const sent: Sent[] = [];
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return Response.json({ resource: BOLT_MCP_URL, authorization_servers: ['https://bolt.new'] });
    if (url.pathname.startsWith('/.well-known/oauth-authorization-server')) {
      return Response.json({
        issuer: 'https://bolt.new',
        authorization_endpoint: 'https://bolt.new/oauth/authorize',
        token_endpoint: 'https://stackblitz.com/oauth/token',
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        ...(opts.revocationEndpoint === null ? {} : { revocation_endpoint: opts.revocationEndpoint ?? 'https://stackblitz.com/oauth/revoke' }),
        ...(opts.authMethods ? { revocation_endpoint_auth_methods_supported: opts.authMethods } : {}),
      });
    }
    if (url.pathname === '/oauth/revoke') {
      const s = { url: url.href, init, body: new URLSearchParams(String(init.body)), headers: new Headers(init.headers) };
      sent.push(s);
      return opts.revoke ? opts.revoke(s) : new Response(null, { status: 200 });
    }
    return new Response('not found', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchSpy);
  return { sent, fetchSpy };
}

/** Everything logged, as one string: no token or client secret may be in it. */
function logged(): string {
  return JSON.stringify([...vi.mocked(console.warn).mock.calls, ...vi.mocked(console.error).mock.calls]);
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('clearBoltConnection', () => {
  it('deletes the connection and returns what the write removed, not an earlier read', async () => {
    const before = connection();
    const after: BoltOAuthState = { ...before, tokens: { access_token: 'a2', token_type: 'Bearer', refresh_token: 'r2' } };
    // A refresh landed between the first read and the write: update() reruns the change on the latest state.
    const racing: BoltStateStore = {
      ...memoryStore(),
      update: async (change) => {
        change(before);
        return change(after);
      },
    };
    expect(await clearBoltConnection(racing)).toBe(after);

    const store = memoryStore(connection());
    expect(await clearBoltConnection(store)).toMatchObject({ tokens: { refresh_token: REFRESH } });
    expect(store.value()).toEqual({});
  });
});

describe('revokeBoltTokens', () => {
  it("revokes the refresh token, then the access token, at the revocation endpoint in Bolt's metadata, through boltFetch", async () => {
    const bolt = fakeBolt();
    expect(await revokeBoltTokens(connection())).toEqual({ revoked: 'ok' });
    expect(bolt.sent.map((s) => [s.url, s.init.method, s.body.get('token'), s.body.get('token_type_hint'), s.body.get('client_id')])).toEqual([
      ['https://stackblitz.com/oauth/revoke', 'POST', REFRESH, 'refresh_token', 'c'],
      ['https://stackblitz.com/oauth/revoke', 'POST', ACCESS, 'access_token', 'c'],
    ]);
    for (const s of bolt.sent) {
      expect(s.init.redirect).toBe('error');
      expect(s.init.signal).toBeInstanceOf(AbortSignal);
      expect(s.headers.get('content-type')).toBe('application/x-www-form-urlencoded');
      expect(s.headers.get('authorization')).toBeNull();
    }
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("authenticates the way the client's registration says", async () => {
    let bolt = fakeBolt();
    await revokeBoltTokens(connection({ client_id: 'c', client_secret: SECRET, token_endpoint_auth_method: 'client_secret_basic' }));
    expect(bolt.sent).toHaveLength(2);
    for (const s of bolt.sent) {
      expect(s.headers.get('authorization')).toBe(`Basic ${btoa(`c:${SECRET}`)}`);
      expect(s.body.has('client_id')).toBe(false);
      expect(s.body.has('client_secret')).toBe(false);
    }

    bolt = fakeBolt();
    await revokeBoltTokens(connection({ client_id: 'c', client_secret: SECRET, token_endpoint_auth_method: 'client_secret_post' }));
    expect(bolt.sent.map((s) => [s.body.get('client_id'), s.body.get('client_secret'), s.headers.get('authorization')])).toEqual([
      ['c', SECRET, null],
      ['c', SECRET, null],
    ]);
  });

  it('only revokes the tokens there are', async () => {
    const bolt = fakeBolt();
    await revokeBoltTokens({ ...connection(), tokens: { access_token: ACCESS, token_type: 'Bearer' } });
    expect(bolt.sent.map((s) => s.body.get('token_type_hint'))).toEqual(['access_token']);
  });

  it('asks Bolt nothing without tokens, or without the client they were issued to', async () => {
    const bolt = fakeBolt();
    expect(await revokeBoltTokens({})).toEqual({ revoked: 'skipped', reason: 'no_tokens' });
    await revokeBoltTokens({ clients: connection().clients, pending: { 'a@x.com': { state: 's', redirectUri: LOCAL, startedAt: new Date().toISOString() } } });
    expect(bolt.fetchSpy).not.toHaveBeenCalled();
    // Tokens kept after their client was dropped (a reconnect whose registration Bolt refused): nothing to authenticate as.
    expect(await revokeBoltTokens({ ...connection(), clients: undefined })).toEqual({ revoked: 'skipped', reason: 'no_client' });
    expect(await revokeBoltTokens({ ...connection(), clients: { 'https://elsewhere.example/callback': { client_id: 'other' } } })).toEqual({ revoked: 'skipped', reason: 'no_client' });
    expect(bolt.fetchSpy).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/client they were issued to/));
  });

  it("logs, and doesn't guess an endpoint, when Bolt's metadata names none", async () => {
    const bolt = fakeBolt({ revocationEndpoint: null });
    expect(await revokeBoltTokens(connection())).toEqual({ revoked: 'skipped', reason: 'no_revocation_endpoint' });
    expect(bolt.sent).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/names no revocation_endpoint/));
  });

  it('refuses a revocation endpoint off Bolt\'s hosts, without sending the tokens there', async () => {
    const bolt = fakeBolt({ revocationEndpoint: 'https://evil.example/oauth/revoke' });
    expect(await revokeBoltTokens(connection())).toEqual({ revoked: 'failed', reason: 'request_failed', failed: ['refresh_token', 'access_token'] });
    expect(bolt.fetchSpy.mock.calls.map(([input]) => new URL(String(input)).hostname)).not.toContain('evil.example');
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/Refusing a Bolt request to evil\.example/));
    expect(logged()).not.toMatch(new RegExp(`${REFRESH}|${ACCESS}`));
  });

  it('logs a refused or failed revocation without the token, and still tries the other one', async () => {
    const bolt = fakeBolt({
      revoke: async (s) => {
        if (s.body.get('token_type_hint') === 'refresh_token') return Response.json({ error: 'invalid_client', error_description: `no ${REFRESH}` }, { status: 401 });
        throw new TypeError('fetch failed');
      },
    });
    const outcome = await revokeBoltTokens(connection({ client_id: 'c', client_secret: SECRET, token_endpoint_auth_method: 'client_secret_post' }));
    expect(outcome).toEqual({ revoked: 'failed', reason: 'refused', status: 401, failed: ['refresh_token', 'access_token'] });
    expect(JSON.stringify(outcome)).not.toMatch(new RegExp(`${REFRESH}|${ACCESS}|${SECRET}|invalid_client`));
    expect(bolt.sent).toHaveLength(2);
    expect(console.warn).toHaveBeenCalledWith('[bolt] Bolt refused to revoke the disconnected refresh_token: HTTP 401 invalid_client');
    expect(console.warn).toHaveBeenCalledWith('[bolt] could not revoke the disconnected access_token at Bolt: fetch failed');
    expect(logged()).not.toMatch(new RegExp(`${REFRESH}|${ACCESS}|${SECRET}`));
  });

  it('gives up after REVOKE_TIMEOUT_MS when Bolt hangs', async () => {
    const timeouts: number[] = [];
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    // Asked for REVOKE_TIMEOUT_MS, given 20 ms: the test needn't wait 5 s.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      timeouts.push(ms);
      return timeout(20);
    });
    // Like fetch: rejects once the signal aborts, or at once when it already has.
    const hang = (signal: AbortSignal) =>
      new Promise<Response>((_, reject) => {
        if (signal.aborted) reject(signal.reason);
        signal.addEventListener('abort', () => reject(signal.reason));
      });
    const bolt = fakeBolt({ revoke: (s) => hang(s.init.signal!) });
    expect(await revokeBoltTokens(connection())).toEqual({ revoked: 'failed', reason: 'request_failed', failed: ['refresh_token', 'access_token'] });
    expect(timeouts).toEqual([REVOKE_TIMEOUT_MS]);
    expect(bolt.sent.map((s) => s.body.get('token_type_hint'))).toEqual(['refresh_token', 'access_token']);
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/could not revoke the disconnected refresh_token at Bolt/));
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/could not revoke the disconnected access_token at Bolt/));
    expect(logged()).not.toMatch(new RegExp(`${REFRESH}|${ACCESS}`));
  });

  it('reports only the tokens Bolt did not revoke', async () => {
    fakeBolt({ revoke: async (s) => new Response(null, { status: s.body.get('token_type_hint') === 'access_token' ? 503 : 200 }) });
    expect(await revokeBoltTokens(connection())).toEqual({ revoked: 'failed', reason: 'refused', status: 503, failed: ['access_token'] });
  });

  it("reports a failed discovery, not a missing endpoint, when Bolt's metadata can't be read", async () => {
    const unreachable = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    vi.stubGlobal('fetch', unreachable);
    expect(await revokeBoltTokens(connection())).toEqual({ revoked: 'failed', reason: 'discovery_failed' });
    expect(unreachable).toHaveBeenCalled();
    vi.stubGlobal('fetch', async () => new Response('down', { status: 500 }));
    expect(await revokeBoltTokens(connection())).toEqual({ revoked: 'failed', reason: 'discovery_failed' });
    expect(logged()).not.toMatch(new RegExp(`${REFRESH}|${ACCESS}`));
  });
});

describe("a run's refresh that Bolt answers after Disconnect", () => {
  const refreshed = { access_token: 'access-token-value-2', token_type: 'Bearer', refresh_token: 'refresh-token-value-2' };

  /** A run that has read the connection the way the SDK does before a refresh: its client, then its tokens. */
  async function runOn(store: BoltStateStore): Promise<BoltOAuthProvider> {
    const run = new BoltOAuthProvider(store, await store.load());
    await run.clientInformation();
    await run.tokens();
    return run;
  }

  it('revokes the tokens it got, as the client it refreshed with, without storing them or holding up the run', async () => {
    const bolt = fakeBolt();
    const store = memoryStore(connection({ client_id: 'c', client_secret: SECRET, token_endpoint_auth_method: 'client_secret_post' }));
    const run = await runOn(store);
    await clearBoltConnection(store);
    await run.saveTokens(refreshed);
    expect(store.value()).toEqual({});
    await vi.waitFor(() => expect(bolt.sent).toHaveLength(2));
    expect(bolt.sent.map((s) => [s.body.get('token'), s.body.get('token_type_hint'), s.body.get('client_id'), s.body.get('client_secret')])).toEqual([
      [refreshed.refresh_token, 'refresh_token', 'c', SECRET],
      [refreshed.access_token, 'access_token', 'c', SECRET],
    ]);
  });

  it('logs a failed revocation without the tokens, and the run goes on', async () => {
    fakeBolt({ revoke: async () => new Response(null, { status: 503 }) });
    const store = memoryStore(connection());
    const run = await runOn(store);
    await clearBoltConnection(store);
    await expect(run.saveTokens(refreshed)).resolves.toBeUndefined();
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalledTimes(2));
    expect(logged()).not.toMatch(new RegExp(`${refreshed.refresh_token}|${refreshed.access_token}`));
  });

  it('revokes nothing while tokens are stored: these (another run saved them first), or a reconnect\'s', async () => {
    const bolt = fakeBolt();
    const savedFirst = memoryStore(connection());
    const late = await runOn(savedFirst);
    await (await runOn(savedFirst)).saveTokens(refreshed);
    await late.saveTokens(refreshed);
    expect(savedFirst.value().tokens).toEqual(refreshed);

    const reconnected = memoryStore(connection());
    const run = await runOn(reconnected);
    await reconnected.update((s) => ({ ...s, tokens: { access_token: 'admin-a', token_type: 'Bearer', refresh_token: 'admin-r' } }));
    await run.saveTokens(refreshed);
    expect(reconnected.value().tokens?.refresh_token).toBe('admin-r');

    // A revocation started by either save would be under way by the time this one's is done.
    const control = memoryStore(connection());
    const disconnected = await runOn(control);
    await clearBoltConnection(control);
    await disconnected.saveTokens({ ...refreshed, refresh_token: 'control-r', access_token: 'control-a' });
    await vi.waitFor(() => expect(bolt.sent).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bolt.sent.map((s) => s.body.get('token'))).toEqual(['control-r', 'control-a']);
  });
});
