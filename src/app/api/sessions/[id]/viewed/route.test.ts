import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * POST /api/sessions/[id]/viewed: who may mark a session viewed, and that the
 * mark is the caller's own, in their org. The DB is a recording stub; the
 * real upsert runs in src/lib/sessions/status.db.test.ts.
 */

const user = vi.hoisted(() => ({ current: { id: 'u1', email: 'u1@example.com' } as { id: string; email: string } | null }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => user.current) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org-a') }));
const getSessionAccess = vi.hoisted(() => vi.fn());
vi.mock('@/lib/sessions/access', () => ({ getSessionAccess }));
const writes = vi.hoisted(() => ({ values: [] as unknown[], set: [] as unknown[] }));
vi.mock('@/lib/db', () => ({
  db: {
    insert: () => ({
      values: (v: unknown) => {
        writes.values.push(v);
        return {
          onConflictDoUpdate: async ({ set }: { set: unknown }) => {
            writes.set.push(set);
          },
        };
      },
    }),
  },
}));

const { POST } = await import('./route');
const post = () => POST(new NextRequest('http://localhost/api/sessions/s1/viewed', { method: 'POST' }), { params: Promise.resolve({ id: 's1' }) });

beforeEach(() => {
  user.current = { id: 'u1', email: 'u1@example.com' };
  getSessionAccess.mockReset();
  writes.values.length = 0;
  writes.set.length = 0;
});

describe('POST /api/sessions/[id]/viewed', () => {
  it('401s without a user', async () => {
    user.current = null;
    expect((await post()).status).toBe(401);
    expect(writes.values).toEqual([]);
  });

  it('404s, writing nothing, when the caller may not view the session in their org', async () => {
    getSessionAccess.mockResolvedValue(null);
    expect((await post()).status).toBe(404);
    getSessionAccess.mockResolvedValue({ canView: false, role: null });
    expect((await post()).status).toBe(404);
    expect(getSessionAccess).toHaveBeenCalledWith('s1', 'u1', 'org-a');
    expect(writes.values).toEqual([]);
  });

  it("upserts the caller's own read, in their org, for a viewer too", async () => {
    getSessionAccess.mockResolvedValue({ canView: true, role: 'viewer' });
    expect((await post()).status).toBe(200);
    expect(writes.values).toEqual([{ userId: 'u1', sessionId: 's1', orgId: 'org-a' }]);
    expect(writes.set[0]).toMatchObject({ orgId: 'org-a' });
    expect(writes.set[0]).toHaveProperty('lastViewedAt');
  });
});
