import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import type { BoltOAuthState, BoltStateStore } from '@/lib/agent/tools/bolt';

/**
 * DELETE oauth (Disconnect) over a mocked Bolt and connection store: the
 * stored tokens are revoked at Bolt's revocation endpoint, through boltFetch,
 * and deleted whether or not Bolt takes the revocation.
 */

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => ({ email: 'admin@acme.com', profileId: 'p-1', orgId: SINGLE_ORG_ID }) }));
const recordAuditEventBestEffort = vi.hoisted(() => vi.fn(async (_event: unknown) => {}));
vi.mock('@/lib/audit', () => ({ recordAuditEventBestEffort }));
const forgetBoltTools = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agent/connectors/bolt', () => ({ forgetBoltTools }));
const stored = vi.hoisted(() => ({ state: {} as BoltOAuthState }));
vi.mock('@/lib/agent/tools/bolt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent/tools/bolt')>()),
  orgBoltStateStore: (): BoltStateStore => ({
    key: 'memory',
    load: async () => stored.state,
    update: async (change) => (stored.state = change(stored.state)),
    clear: async () => {
      stored.state = {};
    },
  }),
}));

const { DELETE } = await import('./route');

const LOCAL = 'http://localhost:3000/api/admin/connectors/bolt/oauth/callback';
let revocations: { url: string; redirect?: RequestRedirect; body: string }[];
let revokeStatus: number;

beforeEach(() => {
  stored.state = {
    tokens: { access_token: 'a1', token_type: 'Bearer', refresh_token: 'r1' },
    redirectUri: LOCAL,
    clients: { [LOCAL]: { client_id: 'c', token_endpoint_auth_method: 'none' } },
  };
  revocations = [];
  revokeStatus = 200;
  recordAuditEventBestEffort.mockClear();
  forgetBoltTools.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return Response.json({ resource: 'https://bolt.new/mcp', authorization_servers: ['https://bolt.new'] });
    if (url.pathname.startsWith('/.well-known/oauth-authorization-server')) {
      return Response.json({
        issuer: 'https://bolt.new',
        authorization_endpoint: 'https://bolt.new/oauth/authorize',
        token_endpoint: 'https://stackblitz.com/oauth/token',
        revocation_endpoint: 'https://stackblitz.com/oauth/revoke',
        response_types_supported: ['code'],
      });
    }
    if (url.href === 'https://stackblitz.com/oauth/revoke') {
      revocations.push({ url: url.href, redirect: init.redirect, body: String(init.body) });
      return new Response(null, { status: revokeStatus });
    }
    return new Response('not found', { status: 404 });
  });
  return () => {
    vi.unstubAllGlobals();
    vi.mocked(console.warn).mockRestore();
  };
});

/** The metadata of the one disconnect audit event recorded. */
function auditedMetadata(): unknown {
  expect(recordAuditEventBestEffort).toHaveBeenCalledTimes(1);
  return (recordAuditEventBestEffort.mock.calls[0][0] as { metadata: unknown }).metadata;
}

async function disconnect(name = 'bolt'): Promise<Response> {
  return DELETE(new Request(`http://localhost:3000/api/admin/connectors/${name}/oauth`, { method: 'DELETE' }), { params: Promise.resolve({ name }) });
}

describe('DELETE oauth (Disconnect)', () => {
  it('revokes the refresh token, then the access token, at Bolt, and deletes the connection', async () => {
    const res = await disconnect();
    expect(res.status).toBe(200);
    expect(revocations.map((r) => [r.url, r.redirect, Object.fromEntries(new URLSearchParams(r.body))])).toEqual([
      ['https://stackblitz.com/oauth/revoke', 'error', { token: 'r1', token_type_hint: 'refresh_token', client_id: 'c' }],
      ['https://stackblitz.com/oauth/revoke', 'error', { token: 'a1', token_type_hint: 'access_token', client_id: 'c' }],
    ]);
    expect(stored.state).toEqual({});
    expect(forgetBoltTools).toHaveBeenCalledWith(SINGLE_ORG_ID);
    expect(recordAuditEventBestEffort).toHaveBeenCalledWith(expect.objectContaining({ action: 'connector.oauth_disconnect', target: 'bolt', metadata: { revoked: 'ok' } }));
  });

  it('still deletes the connection when Bolt refuses the revocation', async () => {
    revokeStatus = 503;
    const res = await disconnect();
    expect(res.status).toBe(200);
    expect(revocations).toHaveLength(2);
    expect(stored.state).toEqual({});
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/HTTP 503/));
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toMatch(/\br1\b|\ba1\b/);
    expect(auditedMetadata()).toEqual({ revoked: 'failed', reason: 'refused', status: 503, failed: ['refresh_token', 'access_token'] });
    expect(JSON.stringify(recordAuditEventBestEffort.mock.calls)).not.toMatch(/\br1\b|\ba1\b/);
  });

  it('audits a revocation skipped for want of the client the tokens were issued to, and deletes the tokens anyway', async () => {
    stored.state = { ...stored.state, clients: undefined };
    expect((await disconnect()).status).toBe(200);
    expect(revocations).toEqual([]);
    expect(stored.state).toEqual({});
    expect(auditedMetadata()).toEqual({ revoked: 'skipped', reason: 'no_client' });
  });

  it('audits that there was nothing to revoke', async () => {
    stored.state = { clients: stored.state.clients };
    expect((await disconnect()).status).toBe(200);
    expect(auditedMetadata()).toEqual({ revoked: 'skipped', reason: 'no_tokens' });
  });

  it('is a 404, touching nothing, for a connector that does not connect with OAuth', async () => {
    expect((await disconnect('github')).status).toBe(404);
    expect(revocations).toEqual([]);
    expect(stored.state.tokens).toBeDefined();
  });
});
