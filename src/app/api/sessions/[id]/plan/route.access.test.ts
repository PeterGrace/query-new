import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * PATCH /api/sessions/[id]/plan through the real session access rules
 * (getSessionAccess, resolveRole), over a DB mocked at the row level: the
 * session row, then the caller's membership row. Only the store is mocked.
 */

const selects: unknown[][] = [];
function chain(): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(selects.shift() ?? []);
      return () => proxy;
    },
  });
  return proxy;
}
vi.mock('@/lib/db', () => ({ db: { select: () => chain() }, getPool: () => ({}) }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => ({ id: 'u1', email: 'u1@example.com' })) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org-a') }));
// A non-member's view falls back to org.settings.sessionsDefaultVisibility.
vi.mock('@/lib/org-config/current', () => ({
  getOrgSection: vi.fn(async () => ({ settings: { sessionsDefaultVisibility: 'private' } })),
}));
const editPlan = vi.fn();
vi.mock('@/lib/plans/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/plans/store')>()),
  editPlan,
}));
vi.mock('@/lib/plans/notify', () => ({ notifyPlanChanged: vi.fn() }));

const { PATCH, GET } = await import('./route');

const params = { params: Promise.resolve({ id: 's1' }) };
const patch = () =>
  PATCH(
    new NextRequest('http://localhost/api/sessions/s1/plan', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 1, purpose: 'Mine' }),
    }),
    params,
  );
const session = (over: Record<string, unknown> = {}) => ({
  userId: 'owner',
  viewAccess: 'private',
  editAccess: 'private',
  title: 'T',
  ...over,
});

beforeEach(() => {
  selects.length = 0;
  editPlan.mockReset();
});

describe('PATCH /api/sessions/[id]/plan access', () => {
  it('403s for a member with the viewer role', async () => {
    selects.push([session()], [{ role: 'viewer' }]);
    expect((await patch()).status).toBe(403);
    expect(editPlan).not.toHaveBeenCalled();
  });

  it('403s for a shared-link visitor with no role (the session is viewable by the org)', async () => {
    selects.push([session({ viewAccess: 'org' })], []);
    expect((await patch()).status).toBe(403);
    expect(editPlan).not.toHaveBeenCalled();
  });

  it('lets that visitor read the plan, read-only', async () => {
    selects.push([session({ viewAccess: 'org' })], [], [
      { id: 'p1', sessionId: 's1', purpose: 'P', steps: [], version: 1, updatedBy: 'agent', updatedAt: new Date(0) },
    ]);
    const res = await GET(new NextRequest('http://localhost/api/sessions/s1/plan'), params);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ canEdit: false, plan: { purpose: 'P' } });
  });

  it('404s when the session is not in the caller org (no session row)', async () => {
    expect((await patch()).status).toBe(404);
  });

  it('lets an editor member through', async () => {
    selects.push([session()], [{ role: 'editor' }]);
    editPlan.mockRejectedValue(new Error('reached the store'));
    await expect(patch()).rejects.toThrow('reached the store');
  });
});
