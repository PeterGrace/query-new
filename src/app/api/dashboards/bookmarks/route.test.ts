import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { SINGLE_ORG_ID } from '@/lib/db/schema';

/**
 * GET /api/dashboards/bookmarks lists only bookmarks whose dashboard the
 * caller can still view. The DB is mocked; the WHERE clause is rendered to SQL
 * so the test pins the condition that reaches Postgres.
 */

const wheres: SQL[] = [];
vi.mock('@/lib/db', () => {
  const query = {
    from: () => query,
    innerJoin: () => query,
    where: (cond: SQL) => {
      wheres.push(cond);
      return query;
    },
    orderBy: async () => [],
  };
  return { db: { select: () => query } };
});
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => ({ id: 'user-1', email: 'u@example.com' })) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => SINGLE_ORG_ID) }));
vi.mock('@/lib/labels/queries', () => ({
  dashboardHasAllLabels: vi.fn(),
  dashboardMatchesLabelName: vi.fn(),
  getLabelsForDashboards: vi.fn(async () => new Map()),
  parseLabelFilter: vi.fn(() => []),
}));

const { GET } = await import('./route');

beforeEach(() => {
  wheres.length = 0;
});

describe('GET /api/dashboards/bookmarks', () => {
  it('keeps out dashboards the caller can no longer view', async () => {
    const res = await GET(new NextRequest('http://localhost/api/dashboards/bookmarks'));
    expect(res.status).toBe(200);
    const q = new PgDialect().sqlToQuery(wheres[0]);
    expect(q.sql).toMatch(
      /\("app"\."dashboards"\."user_id" = \$\d+ or "app"\."dashboards"\."view_access" in \(\$\d+, \$\d+\) or "app"\."dashboards"\."edit_access" = \$\d+\)/,
    );
    expect(q.params).toEqual(expect.arrayContaining(['user-1', 'org', 'public']));
  });
});
