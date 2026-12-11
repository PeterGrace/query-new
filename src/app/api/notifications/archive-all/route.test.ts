import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

/**
 * PATCH /api/notifications/archive-all ("Clear all") over a mocked DB: archives
 * only the loaded IDs in the user's org, and notifies other clients after commit.
 */

const wheres: SQL[] = [];
function chain(result: unknown): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(result);
      return (arg: unknown) => {
        if (prop === 'where') wheres.push(arg as SQL);
        return proxy;
      };
    },
  });
  return proxy;
}
const writes = vi.hoisted(() => ({
  updated: [] as { id: string }[],
  execute: vi.fn(async (_query: SQL) => []),
}));
vi.mock('@/lib/db', () => ({
  db: {
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({
      update: () => chain(writes.updated),
      select: () => chain([{ value: 2 }]),
      execute: writes.execute,
    }),
  },
}));
const currentUser = vi.hoisted(() => ({ value: null as { id: string; email: string } | null }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => currentUser.value }));
const ORG_ID = '66666666-6666-4666-8666-666666666666';
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => ORG_ID) }));

const { PATCH } = await import('./route');

const N1 = '11111111-1111-4111-8111-111111111111';
const N2 = '22222222-2222-4222-8222-222222222222';
const dialect = new PgDialect();

let pg: PGlite;
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`
    CREATE SCHEMA app;
    CREATE TABLE app.notifications (
      id uuid PRIMARY KEY, user_id text, org_id uuid, created_at timestamptz,
      archived_at timestamptz, is_read boolean DEFAULT false
    );
  `);
});
afterAll(async () => { await pg.close(); });

const clear = (body: unknown) =>
  PATCH(new NextRequest('http://localhost/api/notifications/archive-all', { method: 'PATCH', body: JSON.stringify(body) }));

beforeEach(() => {
  wheres.length = 0;
  writes.updated = [{ id: N1 }];
  writes.execute.mockClear();
  currentUser.value = { id: 'u1', email: 'test@example.com' };
});

describe('PATCH /api/notifications/archive-all', () => {
  it('returns 401 signed out', async () => {
    currentUser.value = null;
    expect((await clear({ ids: [N1] })).status).toBe(401);
  });

  it('requires a bounded, nonempty list of UUIDs', async () => {
    for (const body of [{}, { ids: [] }, { ids: ['invalid'] }, { ids: Array(101).fill(N1) }, { ids: [N1], before: '2026-11-24T10:00:00Z' }]) {
      expect((await clear(body)).status).toBe(400);
    }
    expect(wheres).toHaveLength(0);
    expect(writes.execute).not.toHaveBeenCalled();
  });

  it('archives only the loaded IDs, scoped by user and org, and answers the unread count left', async () => {
    const res = await clear({ ids: [N1] });
    expect(await res.json()).toEqual({ unreadCount: 2 });
    const { sql, params } = dialect.sqlToQuery(wheres[0]);
    expect(sql).toBe(
      '("app"."notifications"."user_id" = $1 and "app"."notifications"."org_id" = $2 and "app"."notifications"."archived_at" is null and "app"."notifications"."id" in ($3))',
    );
    expect(params).toEqual(['u1', ORG_ID, N1]);
    expect(writes.execute).toHaveBeenCalledTimes(1);
    const notify = dialect.sqlToQuery(writes.execute.mock.calls[0][0]);
    expect(notify).toMatchObject({ sql: "SELECT pg_notify('user_notifications', $1)", params: [`u1:${N1}`] });
  });

  it('leaves an unseen notification in the same millisecond unread and unarchived', async () => {
    await clear({ ids: [N1] });
    const predicate = dialect.sqlToQuery(wheres[0]);
    await pg.query(`INSERT INTO app.notifications (id, user_id, org_id, created_at) VALUES
      ($1, 'u1', $3, '2026-11-24T10:00:00.123100Z'),
      ($2, 'u1', $3, '2026-11-24T10:00:00.123900Z')`, [N1, N2, ORG_ID]);
    await pg.query(`UPDATE app.notifications SET archived_at = now(), is_read = true WHERE ${predicate.sql}`, predicate.params);
    const { rows } = await pg.query<{ id: string; is_read: boolean; archived: boolean }>(
      'SELECT id, is_read, archived_at IS NOT NULL AS archived FROM app.notifications ORDER BY id',
    );
    expect(rows).toEqual([
      { id: N1, is_read: true, archived: true },
      { id: N2, is_read: false, archived: false },
    ]);
  });

  it('does not notify when no scoped inbox rows were updated', async () => {
    writes.updated = [];
    await clear({ ids: [N1] });
    expect(writes.execute).not.toHaveBeenCalled();
  });
});
