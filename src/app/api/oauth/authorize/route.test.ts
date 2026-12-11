import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** POST /api/oauth/authorize, the consent form's submit: who may approve, and where they are sent. */

const h = vi.hoisted(() => ({
  user: { id: 'u-1', email: 'ann@acme.com' } as { id: string; email: string; isImpersonating?: boolean } | null,
  canManage: true,
}));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => h.user) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org-a') }));
vi.mock('@/lib/mcp-server/access', () => ({ canManageTokens: vi.fn(async () => h.canManage) }));
const createAuthorizationCode = vi.hoisted(() => vi.fn(async (_input: unknown) => 'CODE'));
vi.mock('@/lib/mcp-server/oauth/grants', () => ({ createAuthorizationCode }));
const recordUserAuditEvent = vi.hoisted(() => vi.fn(async (_user: unknown, _event: unknown) => {}));
vi.mock('@/lib/audit', () => ({ recordUserAuditEvent }));

const { POST } = await import('./route');
const { issueClientId } = await import('@/lib/mcp-server/oauth/clients');

const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', 'test-secret');
  vi.stubEnv('APP_URL', 'https://q.example');
  h.user = { id: 'u-1', email: 'ann@acme.com' };
  h.canManage = true;
  createAuthorizationCode.mockClear();
  recordUserAuditEvent.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function submit(fields: Record<string, string> = {}) {
  const body = new URLSearchParams({
    client_id: issueClientId({ name: 'Claude', redirectUris: [CALLBACK] }),
    redirect_uri: CALLBACK,
    response_type: 'code',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    state: 'st',
    org_id: 'org-a',
    decision: 'approve',
    ...fields,
  });
  return POST(new Request('https://q.example/api/oauth/authorize', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', host: 'q.example' }, body: body.toString() }));
}

const location = (res: Response) => new URL(res.headers.get('location')!);

describe('POST /api/oauth/authorize', () => {
  it('sends an approval back with a code, the state and the issuer, and audits it', async () => {
    const res = await submit();
    expect(res.status).toBe(303);
    const url = location(res);
    expect(`${url.origin}${url.pathname}`).toBe(CALLBACK);
    expect(Object.fromEntries(url.searchParams)).toEqual({ code: 'CODE', state: 'st', iss: 'https://q.example' });
    expect(createAuthorizationCode).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-1', orgId: 'org-a', clientName: 'Claude', redirectUri: CALLBACK, codeChallenge: CHALLENGE }));
    expect(recordUserAuditEvent).toHaveBeenCalledWith(h.user, { orgId: 'org-a', action: 'api_token.oauth_authorize', metadata: { client: 'Claude', redirect_host: 'claude.ai' } });
  });

  it('sends a refusal back as access_denied, with no code', async () => {
    const url = location(await submit({ decision: 'deny' }));
    expect(url.searchParams.get('error')).toBe('access_denied');
    expect(url.searchParams.get('code')).toBeNull();

    h.canManage = false;
    expect(location(await submit()).searchParams.get('error')).toBe('access_denied');
    expect(createAuthorizationCode).not.toHaveBeenCalled();
  });

  it('refuses, without a code, when the org changed since the page was shown', async () => {
    const res = await submit({ org_id: 'org-b' });
    expect(res.status).toBe(409);
    expect(res.headers.get('location')).toBeNull();
    expect(createAuthorizationCode).not.toHaveBeenCalled();
  });

  it('refuses a malformed request on the page, never at the client', async () => {
    const res = await submit({ response_type: 'token' });
    expect(res.status).toBe(400);
    expect(res.headers.get('location')).toBeNull();
  });

  it('refuses a signed-out request, an impersonating admin, and a tampered redirect_uri without redirecting', async () => {
    h.user = null;
    expect((await submit()).status).toBe(401);
    h.user = { id: 'u-1', email: 'ann@acme.com', isImpersonating: true };
    expect((await submit()).status).toBe(403);
    h.user = { id: 'u-1', email: 'ann@acme.com' };
    const tampered = await submit({ redirect_uri: 'https://evil.example/cb' });
    expect(tampered.status).toBe(400);
    expect(tampered.headers.get('location')).toBeNull();
    expect(createAuthorizationCode).not.toHaveBeenCalled();
  });
});
