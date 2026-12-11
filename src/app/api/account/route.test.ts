import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const user = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => user.value }));
vi.mock('@/lib/roles/account-deletion', () => ({ deleteOwnAccount: vi.fn() }));

const { DELETE } = await import('./route');
const { deleteOwnAccount } = await import('@/lib/roles/account-deletion');
const { AccessChangeError } = await import('@/lib/roles/manage');

const del = (body: unknown) => DELETE(new NextRequest('http://localhost/api/account', { method: 'DELETE', body: JSON.stringify(body) }));

beforeEach(() => {
  vi.mocked(deleteOwnAccount).mockReset();
  user.value = { id: 'p-1', email: 'ann@acme.com' };
});

describe('DELETE /api/account', () => {
  it('is 401 signed out and 403 while impersonating, deleting nothing', async () => {
    user.value = null;
    expect((await del({ confirmEmail: 'ann@acme.com' })).status).toBe(401);
    user.value = { id: 'p-2', email: 'bob@acme.com', isImpersonating: true, realEmail: 'admin@acme.com' };
    expect((await del({ confirmEmail: 'bob@acme.com' })).status).toBe(403);
    expect(deleteOwnAccount).not.toHaveBeenCalled();
  });

  it("deletes the signed-in person's own account, never one named in the body", async () => {
    expect((await del({ confirmEmail: 'ann@acme.com', profileId: 'p-9' })).status).toBe(400);
    vi.mocked(deleteOwnAccount).mockResolvedValue({ reassigned: [] });
    const res = await del({ confirmEmail: 'ann@acme.com' });
    expect(res.status).toBe(200);
    expect(deleteOwnAccount).toHaveBeenCalledWith({ profileId: 'p-1', email: 'ann@acme.com', confirmEmail: 'ann@acme.com' });
  });

  it('passes on a refusal naming the orgs that block it', async () => {
    vi.mocked(deleteOwnAccount).mockRejectedValue(new AccessChangeError("You're the only owner of Acme. Make someone else an owner there first, or delete the organization.", 409));
    const res = await del({ confirmEmail: 'ann@acme.com' });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('only owner of Acme');
  });
});
