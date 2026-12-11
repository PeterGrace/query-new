import { beforeEach, describe, expect, it, vi } from 'vitest';

// POST /api/orgs/invites/[id]/accept and /decline: auth and request shape. The rules (src/lib/roles/org-members.ts) are mocked here and tested
// in ./org-members.test.ts; only their refusals' mapping is checked.

const INVITE_ID = '6f1c1c4e-8f43-4b8e-9d55-3f7a3c0b2a11';
const ORG = '00000000-0000-0000-0000-0000000000b2';

vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn() }));
vi.mock('@/lib/roles/org-members', () => ({ acceptOrgInvite: vi.fn(), declineOrgInvite: vi.fn() }));

const { POST: ACCEPT } = await import('./[id]/accept/route');
const { POST: DECLINE } = await import('./[id]/decline/route');
const { getAuthenticatedUser } = await import('@/lib/db/helpers');
const { acceptOrgInvite, declineOrgInvite } = await import('@/lib/roles/org-members');
const { AccessChangeError } = await import('@/lib/roles/manage');

type User = Awaited<ReturnType<typeof getAuthenticatedUser>>;
const USER = { id: 'p-1', email: 'me@acme.com' } as User;
const IMPERSONATED = { id: 'p-2', email: 'them@acme.com', isImpersonating: true, realEmail: 'admin@acme.com' } as User;

const call = (handler: typeof ACCEPT, id = INVITE_ID) =>
  handler(new Request(`http://localhost/api/orgs/invites/${id}/x`, { method: 'POST' }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.mocked(getAuthenticatedUser).mockReset().mockResolvedValue(USER);
  vi.mocked(acceptOrgInvite).mockReset().mockResolvedValue({ orgId: ORG, role: 'member' });
  vi.mocked(declineOrgInvite).mockReset().mockResolvedValue();
});

describe.each([
  ['accept', ACCEPT, acceptOrgInvite],
  ['decline', DECLINE, declineOrgInvite],
] as const)('POST %s', (_name, handler, rule) => {
  it('requires a signed-in user, not an impersonating admin', async () => {
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce(null);
    expect((await call(handler)).status).toBe(401);
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce(IMPERSONATED);
    expect((await call(handler)).status).toBe(403);
    expect(rule).not.toHaveBeenCalled();
  });

  it('rejects an id that is not a uuid', async () => {
    expect((await call(handler, 'nope')).status).toBe(400);
    expect(rule).not.toHaveBeenCalled();
  });

  it("answers for the signed-in user's email only", async () => {
    expect((await call(handler)).status).toBe(200);
    expect(rule).toHaveBeenCalledWith('me@acme.com', INVITE_ID);
  });

  it('maps a refusal to its status and message', async () => {
    vi.mocked(rule).mockRejectedValueOnce(new AccessChangeError('This invitation is no longer open', 404));
    const res = await call(handler);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'This invitation is no longer open' });
  });
});

it('accept answers with the org joined', async () => {
  expect(await (await call(ACCEPT)).json()).toEqual({ joined: { orgId: ORG, role: 'member' } });
});
