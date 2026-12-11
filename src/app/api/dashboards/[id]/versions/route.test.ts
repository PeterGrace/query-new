import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getTableName, type SQL, type Table } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

/**
 * Version list route over a mocked DB: a select resolves to the rows queued
 * for its table. Checks who each version is attributed to, relative to the
 * signed-in viewer. The join and filter conditions each query was built with
 * are recorded, rendered to SQL, since the mock does not apply them.
 */

const rows = new Map<string, unknown[]>();
const conditions = new Map<string, { leftJoin?: string; where?: { sql: string; params: unknown[] } }>();
const dialect = new PgDialect();
function chain(): unknown {
  let table = '';
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(rows.get(table) ?? []);
      if (prop === 'from') return (t: Table) => ((table = getTableName(t)), conditions.set(table, {}), proxy);
      if (prop === 'leftJoin') {
        return (t: Table, on: SQL) => {
          conditions.get(table)!.leftJoin = `${getTableName(t)} on ${dialect.sqlToQuery(on).sql}`;
          return proxy;
        };
      }
      if (prop === 'where') {
        return (on: SQL) => {
          const { sql, params } = dialect.sqlToQuery(on);
          conditions.get(table)!.where = { sql, params };
          return proxy;
        };
      }
      return () => proxy;
    },
  });
  return proxy;
}
vi.mock('@/lib/db', () => ({ db: { select: () => chain() } }));
const currentUser = vi.hoisted(() => ({ value: null as { id: string; email: string } | null }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => currentUser.value }));
const ORG_ID = '66666666-6666-4666-8666-666666666666';
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: async () => ORG_ID }));

const { GET } = await import('./route');

function version(id: string, authorKind: string, authorUserId: string | null) {
  return {
    id, dashboardId: 'd1', versionNumber: 1, createdAt: new Date('2026-01-15T12:00:00Z'), authorKind, authorUserId,
    changeSummary: null, thumbnail: null, restoredFromVersionId: null, certifiedReviewId: null,
  };
}

async function list() {
  const res = await GET(new NextRequest('http://localhost/api/dashboards/d1/versions'), { params: Promise.resolve({ id: 'd1' }) });
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  rows.clear();
  conditions.clear();
  rows.set('dashboards', [{ userId: 'owner-id', viewAccess: 'private', editAccess: 'org' }]);
  currentUser.value = { id: 'owner-id', email: 'owner@example.com' };
});

describe('GET /api/dashboards/[id]/versions', () => {
  it('returns 401 signed out', async () => {
    currentUser.value = null;
    expect((await list()).status).toBe(401);
  });

  it('marks a version the viewer saved as theirs', async () => {
    rows.set('dashboard_versions', [{ version: version('v1', 'user', 'owner-id'), authorEmail: 'owner@example.com' }]);
    const { body } = await list();
    expect(body[0]).toMatchObject({ id: 'v1', author_email: 'owner@example.com', author_is_viewer: true });
  });

  it('attributes a version another editor saved to that editor', async () => {
    rows.set('dashboard_versions', [{ version: version('v2', 'user', 'sam-id'), authorEmail: 'sam@example.com' }]);
    const { body } = await list();
    expect(body[0]).toMatchObject({ id: 'v2', author_email: 'sam@example.com', author_is_viewer: false });
  });

  it('joins each version to the profile of its author', async () => {
    await list();
    expect(conditions.get('dashboard_versions')?.leftJoin).toBe(
      'profiles on "app"."profiles"."id" = "app"."dashboard_versions"."author_user_id"',
    );
  });

  // The version list (and its authors' emails) is reached only through this check.
  it("reads the dashboard only within the caller's org", async () => {
    await list();
    expect(conditions.get('dashboards')?.where).toEqual({
      sql: '("app"."dashboards"."id" = $1 and "app"."dashboards"."org_id" = $2)',
      params: ['d1', ORG_ID],
    });
  });

  it('lists only the requested dashboard\'s versions', async () => {
    await list();
    expect(conditions.get('dashboard_versions')?.where).toEqual({
      sql: '"app"."dashboard_versions"."dashboard_id" = $1',
      params: ['d1'],
    });
  });

  it('does not mark a version without an author as the viewer\'s', async () => {
    rows.set('dashboard_versions', [{ version: version('v3', 'baseline', null), authorEmail: null }]);
    const { body } = await list();
    expect(body[0]).toMatchObject({ id: 'v3', author_email: null, author_is_viewer: false });
  });
});
