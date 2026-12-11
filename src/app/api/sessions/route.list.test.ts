import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

/**
 * GET /api/sessions (the list): the `pinned` flag comes from the caller's own
 * pins in the active org only, so a pin by someone the session is shared with,
 * or one left in another org, never shows. The DB is mocked by table: each
 * query records the table it reads and its WHERE, which is rendered to SQL so
 * the test pins the condition that reaches Postgres.
 */

const queries: { table: unknown; where?: SQL; limit?: unknown; offset?: unknown }[] = [];
type Query = { table: unknown; where?: SQL; limit?: unknown; offset?: unknown };
const results = new Map<unknown, unknown[] | ((q: Query) => unknown[])>();

function chain(): unknown {
  const q: { table: unknown; where?: SQL; limit?: unknown; offset?: unknown } = { table: null };
  queries.push(q);
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => {
        const result = results.get(q.table);
        resolve(typeof result === 'function' ? result(q) : (result ?? []));
      };
      return (...args: unknown[]) => {
        if (prop === 'from') q.table = args[0];
        if (prop === 'where') q.where = args[0] as SQL;
        if (prop === 'limit') q.limit = args[0];
        if (prop === 'offset') q.offset = args[0];
        return proxy;
      };
    },
  });
  return proxy;
}

vi.mock('@/lib/db', () => ({ db: { select: chain, selectDistinctOn: chain } }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => ({ id: 'u1', email: 'u1@example.com' }) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: async () => 'org-a' }));
vi.mock('@/lib/labels/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/labels/queries')>()),
  getLabelsForSessions: async () => new Map(),
}));
vi.mock('@/lib/sessions/status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/sessions/status')>()),
  getSessionStatuses: async () => new Map(),
}));

const { sessions, sessionPins } = await import('@/lib/db/schema');
const { GET } = await import('./route');
const list = (qs = '') => GET(new NextRequest(`http://localhost/api/sessions${qs}`));
const row = (id: string) => ({ id, title: id, createdAt: null, updatedAt: null, userId: 'u1' });

beforeEach(() => {
  queries.length = 0;
  results.clear();
});

describe('GET /api/sessions: pinned', () => {
  it("flags the caller's pinned sessions, read from their own pins in the active org", async () => {
    results.set(sessions, [row('s1'), row('s2')]);
    results.set(sessionPins, [{ sessionId: 's2' }]);

    const body = await (await list()).json();

    expect(body.sessions.map((s: { id: string; pinned: boolean }) => [s.id, s.pinned])).toEqual([
      ['s1', false],
      ['s2', true],
    ]);
    const pins = queries.filter((q) => q.table === sessionPins);
    expect(pins).toHaveLength(1);
    const { sql, params } = new PgDialect().sqlToQuery(pins[0].where!);
    expect(sql).toBe(
      '("app"."session_pins"."user_id" = $1 and "app"."session_pins"."org_id" = $2 and "app"."session_pins"."session_id" in ($3, $4))',
    );
    expect(params).toEqual(['u1', 'org-a', 's1', 's2']);
  });

  it('reads no pins for an empty list', async () => {
    const body = await (await list()).json();
    expect(body.sessions).toEqual([]);
    expect(queries.some((q) => q.table === sessionPins)).toBe(false);
  });
});

describe('GET /api/sessions: pins beyond the page', () => {
  const fullPage = Array.from({ length: 100 }, (_, i) => row(`s${i}`));
  // The page query pages with offset; the pins query doesn't.
  const pageThenPins = (q: Query) => (q.offset !== undefined ? fullPage : [row('old-pin')]);

  it("adds the caller's pins older than a full first page", async () => {
    results.set(sessions, pageThenPins);
    results.set(sessionPins, [{ sessionId: 'old-pin' }]);

    const body = await (await list()).json();

    expect(body.sessions).toHaveLength(101);
    expect(body.sessions.at(-1)).toMatchObject({ id: 'old-pin', pinned: true });
    expect(body.nextOffset).toBe(100);
    expect(queries.filter((q) => q.table === sessions)[1].limit).toBe(100);
    // The pins query's EXISTS: the caller's own pins in the active org.
    const pinned = queries.find((q) => q.table === sessionPins && q.where && new PgDialect().sqlToQuery(q.where).sql.includes('"app"."sessions"."id"'));
    const { sql, params } = new PgDialect().sqlToQuery(pinned!.where!);
    expect(sql).toBe(
      '("app"."session_pins"."session_id" = "app"."sessions"."id" and "app"."session_pins"."user_id" = $1 and "app"."session_pins"."org_id" = $2)',
    );
    expect(params).toEqual(['u1', 'org-a']);
  });

  it.each(['?offset=100', '?limit=100', '?search=x'])('adds none for %s', async (qs) => {
    results.set(sessions, pageThenPins);
    const body = await (await list(qs)).json();
    expect(body.sessions).toHaveLength(100);
    expect(queries.filter((q) => q.table === sessions)).toHaveLength(1);
  });

  it('adds none when the page is not full', async () => {
    results.set(sessions, [row('s1')]);
    await list();
    expect(queries.filter((q) => q.table === sessions)).toHaveLength(1);
  });
});

describe('GET /api/sessions: limit', () => {
  const listLimit = () => queries.find((q) => q.table === sessions)?.limit;

  it('defaults to a bounded page without one', async () => {
    await list();
    expect(listLimit()).toBe(100);
  });

  it('applies a bounded offset to the database query', async () => {
    await list('?offset=100');
    expect(queries.find((q) => q.table === sessions)?.offset).toBe(100);
    queries.length = 0;
    await list('?offset=Infinity');
    expect(queries.find((q) => q.table === sessions)?.offset).toBe(0);
    queries.length = 0;
    await list('?offset=100500');
    expect(queries.find((q) => q.table === sessions)?.offset).toBe(100500);
  });

  it('reads only the newest rows asked for, capped', async () => {
    await list('?limit=5');
    expect(listLimit()).toBe(5);
    queries.length = 0;
    await list('?limit=100000');
    expect(listLimit()).toBe(100);
  });

  it.each(['0', '-3', '2.5', 'abc', ''])('defaults invalid limit=%s', async (value) => {
    await list(`?limit=${value}`);
    expect(listLimit()).toBe(100);
  });
});
