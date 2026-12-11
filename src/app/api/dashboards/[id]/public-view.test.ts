import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getTableName, type Table } from 'drizzle-orm';
import { SINGLE_ORG_ID } from '@/lib/db/schema';

/**
 * A public dashboard answers signed-out requests (GET /api/dashboards/[id] and
 * /widgets) without the SQL behind its widgets, their data sources or the
 * owner's ids; same-org signed-in viewers still get them. The DB is mocked: a select
 * resolves to the rows queued for its table, whatever order the route runs them in.
 */

const SQL = 'select secret from reporting.marts.revenue';
const NOW = new Date('2026-01-01T00:00:00.000Z');

// Rows by table name; a function gets the select's fields (the bookmark table
// is read both as a count and as the viewer's own row).
const rows = new Map<string, (fields?: Record<string, unknown>) => unknown[]>();
function chain(fields?: Record<string, unknown>): unknown {
  let table: string | undefined;
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(table ? (rows.get(table)?.(fields) ?? []) : []);
      if (prop === 'from') return (t: Table) => ((table = getTableName(t)), proxy);
      return () => proxy;
    },
  });
  return proxy;
}
vi.mock('@/lib/db', () => ({ db: { select: (fields?: Record<string, unknown>) => chain(fields) } }));
const currentUser = vi.hoisted(() => ({ value: null as { id: string; email: string } | null }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => currentUser.value }));
const LABEL = vi.hoisted(() => ({
  id: 'l1', name: 'Board', description: null, color: 'blue',
  owner: { id: 'owner-id', email: 'owner@acme.com' },
  created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
}));
vi.mock('@/lib/labels/queries', () => ({ getDashboardLabels: async () => [LABEL] }));
const STALENESS = vi.hoisted(() => ({
  edited: { version_number: 4, changed_widgets: 1, added_widgets: 0, removed_widgets: 0, title_changed: false },
  recertify_due_at: '2026-04-01T00:00:00.000Z',
  recertify_due: true,
}));
vi.mock('@/lib/dashboards/certification', () => ({
  loadCertificationLapse: async () => null,
  loadCertificationStaleness: async () => STALENESS,
  revokeCertificationIfChangedSafe: vi.fn(),
}));

const dashboardRoute = await import('./route');
const widgetsRoute = await import('./widgets/route');

const DASHBOARD = {
  id: 'd1', orgId: SINGLE_ORG_ID, userId: 'owner-id', sessionId: 'session-id', title: 'Revenue', description: null,
  layoutConfig: { columns: 12, rowHeight: 80 }, filterDefinitions: [], filterValues: {},
  viewAccess: 'public', editAccess: 'private', thumbnail: null, activeVersionId: null,
  certifiedBy: 'certifier-id', certifiedAt: NOW, createdAt: NOW, updatedAt: NOW,
};
const KPI = {
  id: 'w1', dashboardId: 'd1', type: 'kpi', title: 'Users', config: { label: 'Users', value: 3 },
  position: { x: 0, y: 0, w: 3, h: 2 }, datasetId: null, query: SQL, queryParams: { region: 'region' },
  dataSource: { kind: 'snowflake', query: SQL }, sortOrder: 0, createdAt: NOW, updatedAt: NOW,
};
// SQL only in its config: per grain and on the aggregate.
const CHART = {
  ...KPI, id: 'w2', type: 'chart', title: 'Revenue', query: null, queryParams: null, dataSource: null, sortOrder: 1,
  config: {
    type: 'bar', data: [{ day: '2026-01-01', n: 1 }], xAxis: 'day', yAxis: 'n',
    granularity: { active: 'day', options: [{ key: 'day', label: 'Daily', data: [{ day: '2026-01-01', n: 1 }], query: SQL }] },
    aggregate: { label: 'Total', query: SQL, values: { n: 1 } },
  },
};

const params = { params: Promise.resolve({ id: 'd1' }) };
const getDashboard = async () =>
  (await dashboardRoute.GET(new NextRequest('http://localhost/api/dashboards/d1'), params)).json();
const getWidgets = async () =>
  (await widgetsRoute.GET(new NextRequest('http://localhost/api/dashboards/d1/widgets'), params)).json();

beforeEach(() => {
  rows.clear();
  rows.set('dashboards', () => [DASHBOARD]);
  rows.set('dashboard_widgets', () => [KPI, CHART]);
  rows.set('dashboard_bookmarks', (fields) => (fields && 'count' in fields ? [{ count: 2 }] : []));
  currentUser.value = null;
});

describe('a public dashboard, signed out', () => {
  it('GET /api/dashboards/[id] carries no SQL anywhere', async () => {
    expect(JSON.stringify(await getDashboard())).not.toContain('secret');
  });

  it("GET /api/dashboards/[id] withholds the owner's user and session ids", async () => {
    const body = await getDashboard();

    expect(body).not.toHaveProperty('user_id');
    expect(body).not.toHaveProperty('session_id');
  });

  it('GET /api/dashboards/[id] keeps the dashboard and what its widgets render', async () => {
    const body = await getDashboard();

    expect(body).toMatchObject({ id: 'd1', title: 'Revenue', bookmark_count: 2, can_edit: false });
    expect(body.widgets[0]).toMatchObject({ id: 'w1', config: { label: 'Users', value: 3 }, has_query: true });
  });

  it("GET /api/dashboards/[id] keeps a chart's data and per-grain drill-down but not its config SQL", async () => {
    const body = await getDashboard();

    expect(body.widgets[1]).toMatchObject({
      id: 'w2',
      has_query: false,
      config: {
        data: [{ day: '2026-01-01', n: 1 }],
        granularity: { options: [{ key: 'day', has_query: true }] },
        aggregate: { label: 'Total', values: { n: 1 } },
      },
    });
    expect(body.widgets[1].config.granularity.options[0]).not.toHaveProperty('query');
    expect(body.widgets[1].config.aggregate).not.toHaveProperty('query');
  });

  it('GET /api/dashboards/[id] withholds label owners', async () => {
    const body = await getDashboard();

    expect(body.labels).toEqual([expect.objectContaining({ id: 'l1', name: 'Board' })]);
    expect(body.labels[0]).not.toHaveProperty('owner');
    expect(JSON.stringify(body)).not.toContain('owner@acme.com');
  });

  it('GET /api/dashboards/[id] withholds the certifier id but stays certified', async () => {
    const body = await getDashboard();

    expect(JSON.stringify(body)).not.toContain('certifier-id');
    expect(body.certified_by).toBeTruthy();
  });

  it("GET /api/dashboards/[id] withholds the certification's staleness", async () => {
    const body = await getDashboard();

    expect(body).not.toHaveProperty('certification_staleness');
  });

  it('GET /api/dashboards/[id]/widgets carries no SQL anywhere', async () => {
    expect(JSON.stringify(await getWidgets())).not.toContain('secret');
  });

  it('GET /api/dashboards/[id]/widgets withholds query params but flags the query', async () => {
    const body = await getWidgets();

    expect(body[0]).not.toHaveProperty('query_params');
    expect(body[0]).toMatchObject({ id: 'w1', has_query: true });
  });
});

describe('a public dashboard, signed in to another org', () => {
  beforeEach(() => {
    currentUser.value = { id: 'viewer-b', email: 'b@example.test' };
    rows.set('dashboards', () => [{ ...DASHBOARD, orgId: 'org-a' }]);
  });

  it("withholds the owner's user and session ids", async () => {
    const body = await getDashboard();

    expect(body).not.toHaveProperty('user_id');
    expect(body).not.toHaveProperty('session_id');
  });

  it('withholds label owners', async () => {
    const body = await getDashboard();

    expect(body.labels).toEqual([expect.objectContaining({ id: 'l1', name: 'Board' })]);
    expect(body.labels[0]).not.toHaveProperty('owner');
  });

  it('redacts the certifier id but keeps the badge and staleness', async () => {
    const body = await getDashboard();

    expect(body.certified_by).toBe('redacted');
    expect(body.certified_at).toBe(NOW.toISOString());
    expect(body.certification_staleness).toEqual(STALENESS);
  });

  it('leaves an uncertified dashboard uncertified', async () => {
    rows.set('dashboards', () => [{ ...DASHBOARD, orgId: 'org-a', certifiedBy: null, certifiedAt: null }]);

    expect((await getDashboard()).certified_by).toBeNull();
  });

  it('keeps widget SQL, params, data sources and chart config SQL', async () => {
    const body = await getDashboard();

    expect(body.widgets[0]).toMatchObject({ query: SQL, query_params: { region: 'region' }, data_source: { kind: 'snowflake', query: SQL } });
    expect(body.widgets[1].config).toMatchObject({ granularity: { options: [{ query: SQL }] }, aggregate: { query: SQL } });
    expect(body).toMatchObject({ is_owner: false, can_edit: false, can_refresh: false });
  });
});

describe('a public dashboard, signed in', () => {
  beforeEach(() => {
    currentUser.value = { id: 'viewer-id', email: 'v@example.com' };
  });

  it("GET /api/dashboards/[id] still includes the owner's ids", async () => {
    expect(await getDashboard()).toMatchObject({ user_id: 'owner-id', session_id: 'session-id' });
  });

  it("GET /api/dashboards/[id] still includes a widget's SQL, params and data source", async () => {
    const body = await getDashboard();

    expect(body.widgets[0]).toMatchObject({ query: SQL, query_params: { region: 'region' }, data_source: { kind: 'snowflake', query: SQL } });
  });

  it("GET /api/dashboards/[id] still includes a chart's config SQL", async () => {
    const body = await getDashboard();

    expect(body.widgets[1].config).toMatchObject({ granularity: { options: [{ query: SQL }] }, aggregate: { query: SQL } });
  });

  it('GET /api/dashboards/[id] still includes label owners', async () => {
    expect((await getDashboard()).labels[0]).toMatchObject({ owner: { email: 'owner@acme.com' } });
  });

  it('GET /api/dashboards/[id] still includes the certifier id', async () => {
    expect((await getDashboard()).certified_by).toBe('certifier-id');
  });

  it("GET /api/dashboards/[id] includes the certification's staleness", async () => {
    const body = await getDashboard();

    expect(body.certification_staleness).toEqual(STALENESS);
  });

  it('GET /api/dashboards/[id]/widgets still includes the SQL', async () => {
    const body = await getWidgets();

    expect(body[0]).toMatchObject({ query: SQL, data_source: { kind: 'snowflake', query: SQL } });
  });
});
