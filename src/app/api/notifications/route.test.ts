import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

/**
 * GET /api/notifications over a mocked DB: each notification carries the app
 * path it opens. The query's WHERE clause is recorded and rendered to SQL.
 */

let rows: unknown[] = [];
const wheres: SQL[] = [];
function chain(): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(rows);
      return (arg: unknown) => {
        if (prop === 'where') wheres.push(arg as SQL);
        return proxy;
      };
    },
  });
  return proxy;
}
vi.mock('@/lib/db', () => ({ db: { select: () => chain() } }));
const currentUser = vi.hoisted(() => ({ value: null as { id: string; email: string } | null }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => currentUser.value }));
const ORG_ID = '66666666-6666-4666-8666-666666666666';
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => ORG_ID) }));

const { GET } = await import('./route');

function notification(overrides: { link: string | null; scheduledQueryId: string | null }) {
  return { id: 'n1', userId: 'u1', type: 'threshold_alert', title: 'Alert', body: 'b', isRead: false, createdAt: null, commentId: null, scheduledQueryRunId: null, ...overrides };
}

async function list() {
  const res = await GET(new NextRequest('http://localhost/api/notifications?limit=20'));
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  rows = [];
  wheres.length = 0;
  currentUser.value = { id: 'u1', email: 'test@example.com' };
});

describe('GET /api/notifications', () => {
  it('returns 401 signed out', async () => {
    currentUser.value = null;
    expect((await list()).status).toBe(401);
  });

  it("lists only the signed-in user's notifications in the org they act in", async () => {
    await list();
    const { sql, params } = new PgDialect().sqlToQuery(wheres[0]);
    expect({ sql, params }).toEqual({
      sql: '("app"."notifications"."user_id" = $1 and "app"."notifications"."org_id" = $2 and "app"."notifications"."archived_at" is null)',
      params: ['u1', ORG_ID],
    });
  });

  it('lists the archived ones with archived=true', async () => {
    await GET(new NextRequest('http://localhost/api/notifications?archived=true'));
    expect(new PgDialect().sqlToQuery(wheres[0]).sql).toContain('"app"."notifications"."archived_at" is not null');
  });

  it("links a threshold alert to its query's run history", async () => {
    rows = [notification({ link: null, scheduledQueryId: 'q1' })];
    expect((await list()).body.notifications[0].link).toBe('/settings/scheduled-queries?history=q1');
  });

  it('does not return a stored link that leaves the app', async () => {
    rows = [notification({ link: '//evil.example/x', scheduledQueryId: null })];
    expect((await list()).body.notifications[0].link).toBeNull();
  });
});
