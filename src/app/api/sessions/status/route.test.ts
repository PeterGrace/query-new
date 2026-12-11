import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PgDialect } from 'drizzle-orm/pg-core';
import { and, type SQL } from 'drizzle-orm';
import { sessions } from '@/lib/db/schema';

const ID = '11111111-1111-4111-8111-111111111111';
const NEXT = '22222222-2222-4222-8222-222222222222';
const queries: { fields?: Record<string, unknown>; table?: unknown; where?: SQL; limit?: number }[] = [];
let newer = false;
function select(fields?: Record<string, unknown>) {
  const q: (typeof queries)[number] = { fields };
  queries.push(q);
  const proxy: unknown = new Proxy(() => {}, { get(_target, prop) {
    if (prop === 'then') return (resolve: (value: unknown) => void) => resolve(
      q.fields && Object.keys(q.fields).length === 1 ? (newer ? [{ id: NEXT }] : []) :
        q.table === sessions ? [{ id: ID, title: 'First', updatedAt: new Date('2026-12-01') }] : [],
    );
    return (...args: unknown[]) => {
      if (prop === 'from') q.table = args[0];
      if (prop === 'where') q.where = args[0] as SQL;
      if (prop === 'limit') q.limit = args[0] as number;
      return proxy;
    };
  } });
  return proxy;
}
const getSessionStatuses = vi.fn(async () => new Map());
vi.mock('@/lib/db', () => ({ db: { select } }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => ({ id: ID }) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: async () => NEXT }));
vi.mock('@/lib/sessions/status', () => ({ getSessionStatuses, listedSessionsWhere: (_u: string, _o: string, ...extra: (SQL | undefined)[]) => and(...extra), NO_STATUS: { status: null } }));
const { GET } = await import('./route');
const get = (query: string) => GET(new NextRequest(`http://localhost/api/sessions/status?${query}`));

beforeEach(() => { queries.length = 0; newer = false; getSessionStatuses.mockClear(); });

describe('session status page', () => {
  it('limits and filters status rows by requested IDs and checks for a newer head separately', async () => {
    newer = true;
    const response = await get(`ids=${ID}&updatedAt=2026-12-01T00%3A00%3A00.000Z&headId=${ID}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ hasNewer: true, sessions: [{ id: ID }] });
    expect(queries).toHaveLength(2);
    expect(queries[0].limit).toBe(200);
    const first = new PgDialect().sqlToQuery(queries[0].where!);
    expect(first.sql).toContain('in ($1)');
    expect(first.params).toEqual([ID]);
    expect(queries[1].limit).toBe(1);
    const second = new PgDialect().sqlToQuery(queries[1].where!);
    expect(second.sql).toContain('updated_at');
    expect(second.sql).toContain('id');
    expect(second.params).toContain(ID);
    expect(getSessionStatuses).toHaveBeenCalledWith([ID], ID, NEXT);
  });

  it('counts from the millisecond after the head, as its JSON time drops microseconds', async () => {
    await get(`ids=${ID}&updatedAt=2026-12-01T00%3A00%3A00.000Z&headId=${ID}`);
    const { sql, params } = new PgDialect().sqlToQuery(queries[1].where!);
    expect(sql).toContain('>=');
    expect(sql).toContain(' < ');
    expect(params).toContain('2026-12-01T00:00:00.001Z');
    expect(params).toContain('2026-12-01T00:00:00.000Z');
  });

  it('checks an empty list for any session, under the label filter', async () => {
    newer = true;
    const LABEL = '33333333-3333-4333-8333-333333333333';
    const response = await get(`labels=${LABEL}`);
    expect(await response.json()).toMatchObject({ hasNewer: true, sessions: [] });
    expect(queries).toHaveLength(1);
    const { sql, params } = new PgDialect().sqlToQuery(queries[0].where!);
    expect(sql).toContain('session_labels');
    expect(sql).toContain('true');
    expect(params).toContain(LABEL);
  });

  it('applies the label filter to the newer check', async () => {
    const LABEL = '33333333-3333-4333-8333-333333333333';
    await get(`ids=${ID}&updatedAt=2026-12-01T00%3A00%3A00.000Z&headId=${ID}&labels=${LABEL}`);
    const { sql, params } = new PgDialect().sqlToQuery(queries[1].where!);
    expect(sql).toContain('session_labels');
    expect(params).toContain(LABEL);
  });

  it('counts a session shared with the user since the list was read', async () => {
    await get(`ids=${ID}&updatedAt=2026-12-01T00%3A00%3A00.000Z&headId=${ID}&since=2026-12-02T00%3A00%3A00.000Z`);
    const { sql, params } = new PgDialect().sqlToQuery(queries[1].where!);
    expect(sql).toContain('"session_members"."invited_at" >');
    expect(params).toContain('2026-12-02T00:00:00.000Z');
  });

  it('skips the newer check for a listed page without a head or since', async () => {
    await get(`ids=${ID}`);
    expect(queries).toHaveLength(1);
  });

  it('accepts the page plus pins beyond it', async () => {
    expect((await get(`ids=${Array(200).fill(ID).join(',')}`)).status).toBe(200);
  });

  it('rejects an oversized or invalid page before querying', async () => {
    expect((await get(`ids=${Array(201).fill(ID).join(',')}`)).status).toBe(400);
    expect((await get('since=invalid')).status).toBe(400);
    expect((await get('ids=not-a-uuid')).status).toBe(400);
    expect((await get(`updatedAt=invalid&headId=${ID}`)).status).toBe(400);
    expect(queries).toEqual([]);
  });
});
