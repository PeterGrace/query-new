import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { and, desc, eq, getTableName, lt, type SQL, type Table } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { dashboards, dashboardVersions } from '@/lib/db/schema';
import type { DashboardSnapshot, DashboardWidget } from '@/types';

/**
 * Version diff route over a mocked DB; the diff itself runs for real. A select
 * resolves to the rows queued for its table: the version read picks
 * versionNumber and snapshot, the "previous version" read also picks its id.
 * Each select's where / orderBy / limit is recorded, so the SQL that picks a
 * version can be compared with the same drizzle expression built here.
 */

type Fields = Record<string, unknown> | undefined;
interface Select { table?: string; fields: Fields; where?: SQL; orderBy?: SQL; limit?: number }
const rows = new Map<string, (fields: Fields) => unknown[]>();
const selects: Select[] = [];
function chain(fields: Fields): unknown {
  const select: Select = { fields };
  selects.push(select);
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') {
        return (resolve: (v: unknown) => void) => resolve(select.table ? (rows.get(select.table)?.(fields) ?? []) : []);
      }
      if (prop === 'from') return (t: Table) => ((select.table = getTableName(t)), proxy);
      if (prop === 'where' || prop === 'orderBy' || prop === 'limit') {
        return (arg: SQL & number) => ((select[prop] = arg), proxy);
      }
      return () => proxy;
    },
  });
  return proxy;
}
const dialect = new PgDialect();
const render = (sql: SQL | undefined) => (sql ? dialect.sqlToQuery(sql) : undefined);
const versionSelects = () => selects.filter((s) => s.table === 'dashboard_versions');
const previousSelect = () => versionSelects().find((s) => s.fields && 'id' in s.fields);
vi.mock('@/lib/db', () => ({ db: { select: (fields?: Record<string, unknown>) => chain(fields) } }));
const currentUser = vi.hoisted(() => ({ value: null as { id: string; email: string } | null }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => currentUser.value }));
const ORG_ID = '66666666-6666-4666-8666-666666666666';
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: async () => ORG_ID }));
const live = vi.hoisted(() => ({ snapshot: null as unknown, args: [] as unknown[] }));
vi.mock('@/lib/dashboard/version-manager', () => ({
  buildDashboardSnapshot: async (...args: unknown[]) => ((live.args = args), live.snapshot),
}));

const { GET } = await import('./route');

function snapshot(query: string): DashboardSnapshot {
  const widget = {
    id: 'w1', dashboard_id: 'd1', type: 'kpi', title: 'Users', config: { label: 'Users', value: 1 },
    position: { x: 0, y: 0, w: 3, h: 2 }, dataset_id: null, query, query_params: null, data_source: null,
    sort_order: 0, created_at: '', updated_at: '',
  } satisfies DashboardWidget;
  return {
    schema_version: 1,
    dashboard: { title: 'Revenue', description: null, layout_config: { columns: 12, rowHeight: 80 }, filter_definitions: [], filter_values: {}, thumbnail: null },
    widgets: [widget],
  };
}

const DASHBOARD = { userId: 'owner-id', viewAccess: 'public', editAccess: 'private' };
const VERSION = { versionNumber: 5, snapshot: snapshot('select 5') };
let previous: { id: string; versionNumber: number; snapshot: DashboardSnapshot } | null;

function get(query = '') {
  const request = new NextRequest(`http://localhost/api/dashboards/d1/versions/v5/diff${query}`);
  return GET(request, { params: Promise.resolve({ id: 'd1', versionId: 'v5' }) });
}

const sqlLines = (body: { diff: { widgets: { fields: { label: string; hunks: { lines: { kind: string; text: string }[] }[] }[] }[] } }) =>
  body.diff.widgets[0].fields.find((f) => f.label === 'SQL')!.hunks.flatMap((h) => h.lines);

beforeEach(() => {
  previous = { id: 'v3', versionNumber: 3, snapshot: snapshot('select 3') };
  live.snapshot = snapshot('select live');
  rows.clear();
  selects.length = 0;
  rows.set('dashboards', () => [DASHBOARD]);
  rows.set('dashboard_versions', (fields) => (fields && 'id' in fields ? (previous ? [previous] : []) : [VERSION]));
  currentUser.value = { id: 'owner-id', email: 'owner@example.com' };
});

describe('GET /api/dashboards/[id]/versions/[versionId]/diff', () => {
  it('returns 401 signed out, even on a public dashboard', async () => {
    currentUser.value = null;
    expect((await get()).status).toBe(401);
  });

  it('returns 403 to a viewer who cannot edit the dashboard', async () => {
    currentUser.value = { id: 'viewer-id', email: 'viewer@example.com' };
    expect((await get()).status).toBe(403);
  });

  it('reads nothing from the database when signed out', async () => {
    currentUser.value = null;
    await get();
    expect(selects).toEqual([]);
  });

  it('404s an unknown dashboard', async () => {
    rows.set('dashboards', () => []);
    expect((await get()).status).toBe(404);
  });

  it('names the previous version it compared with', async () => {
    const body = await (await get()).json();
    expect(body.against).toEqual({ id: 'v3', version_number: 3 });
  });

  it('diffs the version against the previous version', async () => {
    const body = await (await get()).json();
    expect(sqlLines(body)).toEqual([
      { kind: 'remove', text: 'select 3' },
      { kind: 'add', text: 'select 5' },
    ]);
  });

  it('picks "previous" as the highest version number below this one, so pruned gaps are skipped', async () => {
    await get();
    const s = previousSelect()!;
    expect(render(s.where)).toEqual(render(and(eq(dashboardVersions.dashboardId, 'd1'), lt(dashboardVersions.versionNumber, 5))));
    expect(render(s.orderBy)).toEqual(render(desc(dashboardVersions.versionNumber)));
    expect(s.limit).toBe(1);
  });

  it('shows the oldest kept version as all new', async () => {
    previous = null;
    const body = await (await get()).json();
    expect(body.against).toBeNull();
    expect(body.diff.widgets).toEqual([expect.objectContaining({ id: 'w1', status: 'added' })]);
  });

  it('diffs against the live dashboard as what a restore would change', async () => {
    const body = await (await get('?against=current')).json();
    expect(body.against).toBeNull();
    expect(sqlLines(body)).toEqual([
      { kind: 'remove', text: 'select live' },
      { kind: 'add', text: 'select 5' },
    ]);
  });

  it('404s against the current dashboard when the live dashboard is gone', async () => {
    live.snapshot = null;
    expect((await get('?against=current')).status).toBe(404);
  });

  it('rejects an unknown comparison', async () => {
    expect((await get('?against=first')).status).toBe(400);
  });

  it('reads the version only within this dashboard', async () => {
    await get();
    const version = versionSelects().find((s) => s.fields && !('id' in s.fields))!;
    expect(render(version.where)).toEqual(render(and(eq(dashboardVersions.id, 'v5'), eq(dashboardVersions.dashboardId, 'd1'))));
  });

  it("reads the dashboard only within the caller's org", async () => {
    await get();
    const dashboard = selects.find((s) => s.table === 'dashboards')!;
    expect(render(dashboard.where)).toEqual(render(and(eq(dashboards.id, 'd1'), eq(dashboards.orgId, ORG_ID))));
  });

  it("builds the live snapshot within the caller's org", async () => {
    await get('?against=current');
    expect(live.args).toEqual(['d1', ORG_ID]);
  });

  it('404s a version this dashboard does not have', async () => {
    rows.set('dashboard_versions', () => []);
    expect((await get()).status).toBe(404);
  });
});
