import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { SINGLE_ORG_ID } from '@/lib/db/schema';

// GET and POST /api/orgs, and POST /api/orgs/active. Auth, the switch and create
// logic are mocked; src/lib/orgs/switch.test.ts and create.test.ts cover the rules.

const OTHER_ORG = '00000000-0000-0000-0000-0000000000b2';
const NEW = { id: OTHER_ORG, slug: 'acme', name: 'Acme' };
const ORGS = [{ id: SINGLE_ORG_ID, slug: 'example', name: 'Example Co', role: 'member' as const, active: true }];

vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn() }));
const recordUserAuditEvent = vi.hoisted(() => vi.fn(async (_user: unknown, _event: unknown) => {}));
vi.mock('@/lib/audit', () => ({ recordUserAuditEvent }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => SINGLE_ORG_ID) }));
vi.mock('@/lib/orgs/create', () => {
  class OrgCreateError extends Error {
    constructor(message: string, readonly status: number) {
      super(message);
    }
  }
  return { OrgCreateError, createOrg: vi.fn() };
});
const INVITES = [{ id: 'i-1', orgId: OTHER_ORG, orgName: 'Acme', role: 'member' as const, expiresAt: '2026-11-20T00:00:00.000Z' }];
vi.mock('@/lib/roles/org-members', () => ({ listMyInvites: vi.fn(async () => INVITES) }));
vi.mock('@/lib/orgs/switch', () => ({
  listMyOrgs: vi.fn(async () => ({ orgs: ORGS, activeOrgId: SINGLE_ORG_ID })),
  switchActiveOrg: vi.fn(async () => true),
}));

const { GET, POST: CREATE } = await import('./route');
const { POST } = await import('./active/route');
const { getAuthenticatedUser } = await import('@/lib/db/helpers');
const { listMyOrgs, switchActiveOrg } = await import('@/lib/orgs/switch');
const { resolveOrgId } = await import('@/lib/orgs/context');
const { listMyInvites } = await import('@/lib/roles/org-members');
const { createOrg, OrgCreateError } = await import('@/lib/orgs/create');

type User = Awaited<ReturnType<typeof getAuthenticatedUser>>;
const USER = { id: 'p-1', email: 'me@example.com' } as User;
const IMPERSONATED = {
  id: 'p-2',
  email: 'them@example.com',
  isImpersonating: true,
  realEmail: 'admin@example.com',
  actingOrgId: SINGLE_ORG_ID,
} as User;

function post(body: unknown, url = 'http://localhost/api/orgs/active'): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv('MULTI_TENANT', '');
  vi.mocked(getAuthenticatedUser).mockResolvedValue(USER);
  vi.mocked(switchActiveOrg).mockClear();
  recordUserAuditEvent.mockClear();
  vi.mocked(listMyOrgs).mockClear();
  vi.mocked(resolveOrgId).mockClear();
  vi.mocked(listMyInvites).mockClear();
  vi.mocked(switchActiveOrg).mockResolvedValue(true);
  vi.mocked(createOrg).mockReset();
  vi.mocked(createOrg).mockResolvedValue(NEW);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/orgs', () => {
  it('requires a signed-in user', async () => {
    vi.stubEnv('MULTI_TENANT', 'true');
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce(null);
    expect((await GET()).status).toBe(401);
  });

  it('answers single-tenant at once: nothing to switch, no auth or database work', async () => {
    vi.mocked(getAuthenticatedUser).mockClear();
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ orgs: [], activeOrgId: SINGLE_ORG_ID, canSwitch: false, invites: [] });
    expect(getAuthenticatedUser).not.toHaveBeenCalled();
  });

  it('lists the orgs, the active one and the open invitations when multi-tenant', async () => {
    vi.stubEnv('MULTI_TENANT', 'true');
    const res = await GET();
    expect(await res.json()).toEqual({ orgs: ORGS, activeOrgId: SINGLE_ORG_ID, canSwitch: true, invites: INVITES });
    expect(listMyInvites).toHaveBeenCalledWith(USER!.email);
  });

  it('allows switching when multi-tenant, except while impersonating', async () => {
    vi.stubEnv('MULTI_TENANT', 'true');
    expect((await (await GET()).json()).canSwitch).toBe(true);
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce(IMPERSONATED);
    expect((await (await GET()).json()).canSwitch).toBe(false);
  });

  it("shows an impersonating admin only the org they act in, not the target's other orgs", async () => {
    vi.stubEnv('MULTI_TENANT', 'true');
    vi.mocked(listMyOrgs).mockResolvedValueOnce({
      orgs: [...ORGS, { id: OTHER_ORG, slug: 'theirs', name: 'Theirs', role: 'admin' as const, active: false }],
      activeOrgId: SINGLE_ORG_ID,
    });
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce(IMPERSONATED);
    expect(await (await GET()).json()).toEqual({ orgs: ORGS, activeOrgId: SINGLE_ORG_ID, canSwitch: false, invites: [] });
    // Nor the target's invitations.
    expect(listMyInvites).not.toHaveBeenCalled();
  });

  it("resolves the active org once, through listMyOrgs, and answers with that resolution's org", async () => {
    vi.stubEnv('MULTI_TENANT', 'true');
    const orgs = [
      { ...ORGS[0], active: false },
      { id: OTHER_ORG, slug: 'acme', name: 'Acme', role: 'member' as const, active: true },
    ];
    vi.mocked(listMyOrgs).mockResolvedValueOnce({ orgs, activeOrgId: OTHER_ORG });
    expect(await (await GET()).json()).toEqual({ orgs, activeOrgId: OTHER_ORG, canSwitch: true, invites: INVITES });
    expect(listMyOrgs).toHaveBeenCalledTimes(1);
    expect(resolveOrgId).not.toHaveBeenCalled();
  });

  it('keeps the resolved active org when the list is empty, rather than falling back', async () => {
    vi.stubEnv('MULTI_TENANT', 'true');
    vi.mocked(listMyOrgs).mockResolvedValueOnce({ orgs: [], activeOrgId: OTHER_ORG });
    expect(await (await GET()).json()).toEqual({ orgs: [], activeOrgId: OTHER_ORG, canSwitch: true, invites: INVITES });
    vi.mocked(listMyOrgs).mockResolvedValueOnce({ orgs: [], activeOrgId: OTHER_ORG });
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce({ ...IMPERSONATED, actingOrgId: OTHER_ORG } as User);
    expect(await (await GET()).json()).toEqual({ orgs: [], activeOrgId: OTHER_ORG, canSwitch: false, invites: [] });
  });
});

describe('POST /api/orgs/active', () => {
  it('requires a signed-in user', async () => {
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce(null);
    expect((await POST(post({ orgId: OTHER_ORG }))).status).toBe(401);
    expect(switchActiveOrg).not.toHaveBeenCalled();
  });

  it('rejects a bad body', async () => {
    for (const body of ['not json', {}, { orgId: 'nope' }, { orgId: OTHER_ORG, extra: 1 }]) {
      expect((await POST(post(body))).status).toBe(400);
    }
    expect(switchActiveOrg).not.toHaveBeenCalled();
  });

  it('refuses while impersonating', async () => {
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce(IMPERSONATED);
    expect((await POST(post({ orgId: OTHER_ORG }))).status).toBe(403);
    expect(switchActiveOrg).not.toHaveBeenCalled();
  });

  it('answers every refusal with the same 404', async () => {
    vi.mocked(switchActiveOrg).mockResolvedValueOnce(false);
    const res = await POST(post({ orgId: OTHER_ORG }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Organization not found' });
    expect(recordUserAuditEvent).not.toHaveBeenCalled();
  });

  it('switches, including back to the deployment org', async () => {
    let res = await POST(post({ orgId: OTHER_ORG }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ activeOrgId: OTHER_ORG });
    expect(switchActiveOrg).toHaveBeenLastCalledWith(USER, OTHER_ORG);
    // Recorded in the org switched to, without the one left: its id isn't that org's to see.
    expect(recordUserAuditEvent).toHaveBeenCalledWith(USER, { orgId: OTHER_ORG, action: 'org.switch', target: OTHER_ORG });

    res = await POST(post({ orgId: SINGLE_ORG_ID }));
    expect(await res.json()).toEqual({ activeOrgId: SINGLE_ORG_ID });
  });
});

describe('POST /api/orgs', () => {
  const create = (body: unknown) => CREATE(post(body, 'http://localhost/api/orgs'));

  beforeEach(() => {
    vi.stubEnv('MULTI_TENANT', 'true');
  });

  it('requires a signed-in user', async () => {
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce(null);
    expect((await create({ name: 'Acme' })).status).toBe(401);
    expect(createOrg).not.toHaveBeenCalled();
  });

  it('is 404 when single-tenant', async () => {
    vi.stubEnv('MULTI_TENANT', '');
    const res = await create({ name: 'Acme' });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
    expect(createOrg).not.toHaveBeenCalled();
  });

  it('refuses while impersonating', async () => {
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce(IMPERSONATED);
    expect((await create({ name: 'Acme' })).status).toBe(403);
    expect(createOrg).not.toHaveBeenCalled();
  });

  it('rejects a bad body', async () => {
    for (const body of ['not json', {}, { name: 1 }, { name: 'Acme', slug: 2 }, { name: 'Acme', extra: 1 }]) {
      expect((await create(body)).status).toBe(400);
    }
    expect(createOrg).not.toHaveBeenCalled();
  });

  it("maps create's refusals to their status", async () => {
    for (const [message, status] of [
      ['"admin" is reserved. Choose another URL.', 400],
      ['That URL is taken', 409],
      ['You can create at most 5 organizations', 429],
    ] as const) {
      vi.mocked(createOrg).mockRejectedValueOnce(new OrgCreateError(message, status));
      const res = await create({ name: 'Acme', slug: 'admin' });
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: message });
    }
  });

  it('creates the org for the user', async () => {
    const res = await create({ name: 'Acme', slug: 'acme' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ org: NEW });
    expect(createOrg).toHaveBeenCalledWith(USER, { name: 'Acme', slug: 'acme' });
  });
});
