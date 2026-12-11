import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * PUT/DELETE /api/sessions/[id]/pin: who may pin, and that the pin is the
 * caller's own, in their org. The DB is a recording stub.
 */

const user = vi.hoisted(() => ({ current: { id: 'u1', email: 'u1@example.com' } as { id: string; email: string } | null }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => user.current) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org-a') }));
const getSessionAccess = vi.hoisted(() => vi.fn());
vi.mock('@/lib/sessions/access', () => ({ getSessionAccess }));
const writes = vi.hoisted(() => ({ inserted: [] as unknown[], deleted: 0 }));
vi.mock('@/lib/db', () => ({
  db: {
    insert: () => ({
      values: (v: unknown) => {
        writes.inserted.push(v);
        return { onConflictDoNothing: async () => {} };
      },
    }),
    delete: () => ({
      where: async () => {
        writes.deleted += 1;
      },
    }),
  },
}));

const { PUT, DELETE } = await import('./route');
const ctx = { params: Promise.resolve({ id: 's1' }) };
const put = () => PUT(new NextRequest('http://localhost/api/sessions/s1/pin', { method: 'PUT' }), ctx);
const del = () => DELETE(new NextRequest('http://localhost/api/sessions/s1/pin', { method: 'DELETE' }), ctx);

beforeEach(() => {
  user.current = { id: 'u1', email: 'u1@example.com' };
  getSessionAccess.mockReset();
  writes.inserted.length = 0;
  writes.deleted = 0;
});

describe('PUT /api/sessions/[id]/pin', () => {
  it('401s without a user', async () => {
    user.current = null;
    expect((await put()).status).toBe(401);
    expect(writes.inserted).toEqual([]);
  });

  it('404s, writing nothing, when the caller may not view the session in their org', async () => {
    getSessionAccess.mockResolvedValue({ canView: false, role: null });
    expect((await put()).status).toBe(404);
    expect(getSessionAccess).toHaveBeenCalledWith('s1', 'u1', 'org-a');
    expect(writes.inserted).toEqual([]);
  });

  it("pins it for the caller only, in their org, for a viewer too", async () => {
    getSessionAccess.mockResolvedValue({ canView: true, role: 'viewer' });
    const res = await put();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pinned: true });
    expect(writes.inserted).toEqual([{ userId: 'u1', sessionId: 's1', orgId: 'org-a' }]);
  });
});

describe('DELETE /api/sessions/[id]/pin', () => {
  it('401s without a user', async () => {
    user.current = null;
    expect((await del()).status).toBe(401);
    expect(writes.deleted).toBe(0);
  });

  it("removes the caller's pin", async () => {
    const res = await del();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pinned: false });
    expect(writes.deleted).toBe(1);
  });
});
