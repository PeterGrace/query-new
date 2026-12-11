import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { SINGLE_ORG_ID } from '@/lib/db/schema';

/**
 * PATCH /api/dashboards/[id]/thumbnail: viewers' browsers capture the card
 * image too, so the value is checked as untrusted (raster data URL only) and
 * a viewer can only fill an empty card, not replace or clear one. The DB is
 * mocked; update WHERE clauses are rendered to SQL to pin what reaches
 * Postgres.
 */

const OWNER = 'owner';
// Distinct from SINGLE_ORG_ID, so a route that hardcoded the default org fails.
const ORG_ID = '66666666-6666-4666-8666-666666666666';
let row: Record<string, unknown> | undefined;
const updates: unknown[] = [];
const updateWheres: SQL[] = [];
let updatedRows: unknown[] = [];

vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({ from: () => ({ where: async () => (row ? [row] : []) }) }),
    update: () => ({
      set: (values: unknown) => {
        updates.push(values);
        return {
          where: (cond: SQL) => {
            updateWheres.push(cond);
            return { returning: async () => updatedRows };
          },
        };
      },
    }),
  },
}));
let userId = 'viewer';
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => ORG_ID) }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => ({ id: userId, email: 'v@example.com' })) }));

const { GET, PATCH } = await import('./route');

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
const patch = (thumbnail: unknown) =>
  PATCH(
    new NextRequest('http://localhost/api/dashboards/d/thumbnail', { method: 'PATCH', body: JSON.stringify({ thumbnail }) }),
    { params: Promise.resolve({ id: 'd' }) },
  );

beforeEach(() => {
  updates.length = 0;
  updateWheres.length = 0;
  updatedRows = [{ id: 'd' }];
  userId = 'viewer';
  row = { id: 'd', userId: OWNER, viewAccess: 'public', editAccess: 'private', thumbnail: null };
});

describe('PATCH /api/dashboards/[id]/thumbnail', () => {
  it.each([
    ['an external URL', 'https://example.com/x.png'],
    ['a same-origin GET URL', '/api/dashboards/d/widgets/w/chat'],
    ['an SVG data URL', 'data:image/svg+xml;base64,PHN2Zz4='],
  ])('refuses %s', async (_name, value) => {
    const res = await patch(value);
    expect(res.status).toBe(400);
    expect(updates).toEqual([]);
  });

  it("lets a viewer's capture fill an empty card", async () => {
    const res = await patch(JPEG);
    expect(res.status).toBe(200);
    expect(updates).toEqual([{ thumbnail: JPEG }]);
  });

  it('does not let a viewer replace the stored card', async () => {
    row = { ...row, thumbnail: 'data:image/jpeg;base64,b3JpZw==' };
    expect((await patch(JPEG)).status).toBe(403);
    expect(updates).toEqual([]);
  });

  it('does not let a viewer clear an empty card', async () => {
    expect((await patch(null)).status).toBe(403);
    expect(updates).toEqual([]);
  });

  it('does not let a viewer clear the stored card', async () => {
    row = { ...row, thumbnail: 'data:image/jpeg;base64,b3JpZw==' };
    expect((await patch(null)).status).toBe(403);
    expect(updates).toEqual([]);
  });

  it("only fills a viewer's capture into a card that is still empty when written", async () => {
    await patch(JPEG);
    expect(new PgDialect().sqlToQuery(updateWheres[0]).sql).toMatch(/"thumbnail" is null/);
  });

  it('refuses a viewer whose capture lost the race to a stored card', async () => {
    updatedRows = [];
    expect((await patch(JPEG)).status).toBe(403);
  });

  it("does not limit the owner's write to an empty card", async () => {
    userId = OWNER;
    await patch(JPEG);
    expect(new PgDialect().sqlToQuery(updateWheres[0]).sql).not.toMatch(/"thumbnail"/);
  });

  it.each([
    ['a viewer', 'viewer'],
    ['the owner', OWNER],
  ])("scopes %s's write to the caller's org", async (_name, id) => {
    userId = id;
    await patch(JPEG);
    const { sql, params } = new PgDialect().sqlToQuery(updateWheres[0]);
    const orgParam = sql.match(/"org_id" = \$(\d+)/)?.[1];
    expect(orgParam).toBeDefined();
    expect(params[Number(orgParam) - 1]).toBe(ORG_ID);
    expect(ORG_ID).not.toBe(SINGLE_ORG_ID);
  });

  it('lets the owner replace the stored card', async () => {
    userId = OWNER;
    row = { ...row, thumbnail: 'data:image/jpeg;base64,b3JpZw==' };
    expect((await patch(JPEG)).status).toBe(200);
    expect(updates).toEqual([{ thumbnail: JPEG }]);
  });

  it('lets the owner clear the stored card', async () => {
    userId = OWNER;
    row = { ...row, thumbnail: 'data:image/jpeg;base64,b3JpZw==' };
    expect((await patch(null)).status).toBe(200);
    expect(updates).toEqual([{ thumbnail: null }]);
  });

  it('refuses a user who cannot view the dashboard', async () => {
    row = { ...row, viewAccess: 'private' };
    expect((await patch(JPEG)).status).toBe(403);
  });
});

describe('GET /api/dashboards/[id]/thumbnail', () => {
  const get = () => GET(new NextRequest('http://localhost/api/dashboards/d/thumbnail'), { params: Promise.resolve({ id: 'd' }) });

  it('serves the stored image to someone who can view the dashboard', async () => {
    row = { ...row, thumbnail: 'data:image/jpeg;base64,b3JpZw==' };
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('orig');
  });

  it("hides a private dashboard's image from others", async () => {
    row = { ...row, viewAccess: 'private', thumbnail: 'data:image/jpeg;base64,b3JpZw==' };
    expect((await get()).status).toBe(404);
  });

  it.each([
    ['no image', null],
    ['an SVG data URL', 'data:image/svg+xml;base64,PHN2Zz4='],
  ])('is not found for %s', async (_name, thumbnail) => {
    row = { ...row, thumbnail };
    expect((await get()).status).toBe(404);
  });
});
