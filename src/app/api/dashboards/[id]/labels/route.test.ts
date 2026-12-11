import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * Who may read and change a dashboard's labels: GET for whoever may view the
 * dashboard (decideDashboardAccess) or an admin; POST and DELETE for the owner
 * or an admin only. Everything is judged in the request's org: a dashboard the
 * reader may not view gets the same 404 as a missing one. The DB is mocked: each select resolves to the next queued
 * rows, or []; inserts and deletes are recorded and resolve to [].
 */

const OWNER = 'owner';
const USER = { id: 'u', email: 'u@example.com' };
const ORG_ID = 'org-1';
const LABELS = [{ id: 'l1', name: 'Board' }];

const selects: unknown[][] = [];
const writes: ('insert' | 'delete')[] = [];
function chain(result: () => unknown): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(result());
      return () => proxy;
    },
  });
  return proxy;
}
vi.mock('@/lib/db', () => ({
  db: {
    select: () => chain(() => selects.shift() ?? []),
    insert: () => (writes.push('insert'), chain(() => [])),
    delete: () => (writes.push('delete'), chain(() => [])),
  },
}));
const currentUser = vi.hoisted(() => ({ value: null as { id: string; email: string } | null }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => currentUser.value }));
// Admin of which org: `${email}@${orgId}`, so admin of another org doesn't count.
const admins = vi.hoisted(() => new Set<string>());
vi.mock('@/lib/admin', () => ({
  isAdmin: async (email: string, orgId: string) => admins.has(`${email}@${orgId}`),
}));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => ORG_ID) }));
const getDashboardLabels = vi.hoisted(() => vi.fn<(id: string) => Promise<unknown>>());
vi.mock('@/lib/labels/queries', () => ({ getDashboardLabels }));
vi.mock('@/lib/labels/attach', () => ({
  checkLabelLimit: () => null,
  resolveLabelForAttach: async () => ({ label: { id: 'l1' } }),
}));

const { GET, POST, DELETE } = await import('./route');

const LABELS_URL = 'http://localhost/api/dashboards/d1/labels';
const params = () => ({ params: Promise.resolve({ id: 'd1' }) });
const get = () => GET(new NextRequest(LABELS_URL), params());
const post = async () => {
  const res = await POST(
    new NextRequest(LABELS_URL, { method: 'POST', body: JSON.stringify({ labelId: 'l1' }) }),
    params(),
  );
  // POST's inferred type allows undefined (resolveLabelForAttach's union); it never returns it.
  if (!res) throw new Error('POST returned no response');
  return res;
};
const del = () => DELETE(new NextRequest(`${LABELS_URL}?labelId=l1`, { method: 'DELETE' }), params());
const dashboard = (over: Partial<{ userId: string; viewAccess: string; editAccess: string }> = {}) =>
  selects.push([{ userId: OWNER, viewAccess: 'private', editAccess: 'private', ...over }]);

beforeEach(() => {
  selects.length = 0;
  writes.length = 0;
  admins.clear();
  currentUser.value = USER;
  getDashboardLabels.mockReset().mockResolvedValue(LABELS);
});

describe('GET /api/dashboards/[id]/labels', () => {
  it("refuses a private dashboard's labels to someone who may not view it, like a missing one", async () => {
    dashboard();

    const res = await get();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Dashboard not found' });
    expect(getDashboardLabels).not.toHaveBeenCalled();
  });

  it('refuses them to an admin of another org', async () => {
    admins.add(`${USER.email}@other-org`);
    dashboard();

    expect((await get()).status).toBe(404);
    expect(getDashboardLabels).not.toHaveBeenCalled();
  });

  it('404s for a dashboard that does not exist', async () => {
    const res = await get();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Dashboard not found' });
    expect(getDashboardLabels).not.toHaveBeenCalled();
  });

  it('requires sign-in, even for a public dashboard', async () => {
    currentUser.value = null;
    dashboard({ viewAccess: 'public' });

    expect((await get()).status).toBe(401);
  });

  it.each([
    ['the owner', { userId: USER.id }],
    ['anyone signed in, when it is public', { viewAccess: 'public' }],
    ['anyone signed in, when the org may edit it', { editAccess: 'org' }],
  ])('lists them for %s', async (_who, over) => {
    dashboard(over);

    const res = await get();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ labels: LABELS });
  });

  it('lists them for an admin, who may change them', async () => {
    admins.add(`${USER.email}@${ORG_ID}`);
    dashboard();

    const res = await get();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ labels: LABELS });
  });

  // Guards the order: an admin still gets 404, not labels, for a missing id.
  it('404s for an admin when the dashboard does not exist', async () => {
    admins.add(`${USER.email}@${ORG_ID}`);

    const res = await get();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Dashboard not found' });
    expect(getDashboardLabels).not.toHaveBeenCalled();
  });
});

describe.each([
  ['POST', post, 'insert', 201],
  ['DELETE', del, 'delete', 200],
] as const)('%s /api/dashboards/[id]/labels', (_method, send, write, okStatus) => {
  it('requires sign-in', async () => {
    currentUser.value = null;
    dashboard({ userId: USER.id });

    expect((await send()).status).toBe(401);
  });

  it('404s for a dashboard that does not exist', async () => {
    const res = await send();

    expect(res.status).toBe(404);
    expect(writes).toEqual([]);
  });

  it.each([
    ['a private dashboard', {}],
    ['a public dashboard', { viewAccess: 'public' }],
    ['a dashboard the org may edit', { editAccess: 'org' }],
  ])('refuses someone other than the owner on %s', async (_what, over) => {
    dashboard(over);

    const res = await send();

    expect(res.status).toBe(403);
    expect(writes).toEqual([]);
  });

  it('lets the owner change them', async () => {
    dashboard({ userId: USER.id });

    const res = await send();

    expect(res.status).toBe(okStatus);
    expect(writes).toEqual([write]);
  });

  it('lets an admin change them', async () => {
    admins.add(`${USER.email}@${ORG_ID}`);
    dashboard();

    const res = await send();

    expect(res.status).toBe(okStatus);
    expect(writes).toEqual([write]);
  });
});
