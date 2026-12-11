import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PgDialect } from 'drizzle-orm/pg-core';
import { getTableName, type SQL, type Table } from 'drizzle-orm';

/**
 * A public dashboard opens from its link in any org and signed out, so the
 * dashboard lookup is the whole grant (GET /api/dashboards/[id] and /widgets).
 * A suspended org's dashboard answers as an unknown one. The DB is mocked: the
 * dashboard lookup runs against a fake that applies the query's own filters
 * (as in mcp-server/tokens.test); widgets and bookmarks are empty.
 */

const OWNER_ORG = '66666666-6666-4666-8666-666666666666';
const OTHER_ORG = '99999999-9999-4999-8999-999999999999';
const ACTIVE_ORG = `exists (select 1 from "app"."organizations" where "app"."organizations"."id" = "app"."dashboards"."org_id" and "app"."organizations"."status" = 'active')`;
const NOW = new Date('2026-01-01T00:00:00.000Z');

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  userOrg: '',
  suspended: false,
}));

vi.mock('@/lib/db', () => {
  const dialect = new PgDialect();
  const select = (fields?: Record<string, unknown>) => {
    let table: string | undefined;
    let where: SQL | undefined;
    const proxy: unknown = new Proxy(() => {}, {
      get(_t, prop) {
        if (prop === 'from') return (t: Table) => ((table = getTableName(t)), proxy);
        if (prop === 'where') return (cond: SQL) => ((where = cond), proxy);
        if (prop === 'then') {
          return (resolve: (v: unknown) => void) => {
            if (table === 'dashboard_bookmarks') return resolve(fields && 'count' in fields ? [{ count: 0 }] : []);
            if (table !== 'dashboards') return resolve([]);
            const w = dialect.sqlToQuery(where!);
            const found = w.params.includes('d1') && (!state.suspended || !w.sql.includes(ACTIVE_ORG));
            resolve(found ? [DASHBOARD] : []);
          };
        }
        return () => proxy;
      },
    });
    return proxy;
  };
  return { db: { select } };
});
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => state.user }));
vi.mock('@/lib/orgs/context', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/orgs/context')>()), resolveOrgId: async () => state.userOrg }));
vi.mock('@/lib/labels/queries', () => ({ getDashboardLabels: async () => [] }));
vi.mock('@/lib/dashboards/certification', () => ({
  loadCertificationLapse: async () => null,
  loadCertificationStaleness: async () => null,
  revokeCertificationIfChangedSafe: vi.fn(),
}));

const dashboardRoute = await import('./route');
const widgetsRoute = await import('./widgets/route');

const OWNER = { id: 'owner-id', email: 'owner@acme.com' };
const OUTSIDER = { id: 'outsider-id', email: 'someone@other.com' };
const DASHBOARD = {
  id: 'd1', orgId: OWNER_ORG, userId: OWNER.id, sessionId: 's1', title: 'Revenue', description: null,
  layoutConfig: {}, filterDefinitions: [], filterValues: {}, viewAccess: 'public', editAccess: 'private',
  thumbnail: null, activeVersionId: null, certifiedBy: null, certifiedAt: null, createdAt: NOW, updatedAt: NOW,
};

const params = { params: Promise.resolve({ id: 'd1' }) };
const getDashboard = () => dashboardRoute.GET(new NextRequest('http://localhost/api/dashboards/d1'), params);
const getWidgets = () => widgetsRoute.GET(new NextRequest('http://localhost/api/dashboards/d1/widgets'), params);

beforeEach(() => {
  state.user = null;
  state.userOrg = '';
  state.suspended = false;
});

const viewers = [
  ['a signed-out viewer', null, ''],
  ['a viewer of another org', OUTSIDER, OTHER_ORG],
] as const;

describe("a suspended org's public dashboard", () => {
  beforeEach(() => {
    state.suspended = true;
  });

  it.each(viewers)('GET /api/dashboards/[id] answers %s as unknown', async (_who, user, org) => {
    state.user = user;
    state.userOrg = org;
    const res = await getDashboard();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Dashboard not found' });
  });

  it.each(viewers)('GET /api/dashboards/[id]/widgets answers %s as unknown', async (_who, user, org) => {
    state.user = user;
    state.userOrg = org;
    const res = await getWidgets();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
  });
});

describe("an active org's public dashboard", () => {
  it.each(viewers)('GET /api/dashboards/[id] still opens for %s', async (_who, user, org) => {
    state.user = user;
    state.userOrg = org;
    const res = await getDashboard();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: 'd1', title: 'Revenue', is_owner: false });
  });

  it.each(viewers)('GET /api/dashboards/[id]/widgets still opens for %s', async (_who, user, org) => {
    state.user = user;
    state.userOrg = org;
    expect((await getWidgets()).status).toBe(200);
  });

  it('still opens for its owner, who can edit and refresh it', async () => {
    state.user = OWNER;
    state.userOrg = OWNER_ORG;
    const res = await getDashboard();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ is_owner: true, can_edit: true, can_refresh: true });
    expect((await getWidgets()).status).toBe(200);
  });
});
