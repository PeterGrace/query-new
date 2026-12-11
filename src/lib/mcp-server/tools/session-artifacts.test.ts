import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

/** Rows each successive `db.select()` resolves to, in query order; every select, where, orderBy and limit, to assert on. */
let rows: unknown[][] = [];
let selects: Record<string, unknown>[] = [];
let wheres: SQL[] = [];
let orderBys: SQL[][] = [];
let limits: number[] = [];

vi.mock('@/lib/db', () => {
  const chain = () => {
    const q: Record<string, unknown> = {};
    for (const method of ['from', 'innerJoin']) q[method] = () => q;
    q.limit = (n: number) => {
      limits.push(n);
      return q;
    };
    q.where = (condition: SQL) => {
      wheres.push(condition);
      return q;
    };
    q.orderBy = (...by: SQL[]) => {
      orderBys.push(by);
      return q;
    };
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(rows.shift() ?? []).then(resolve, reject);
    return q;
  };
  return {
    db: {
      select: (fields: Record<string, unknown>) => {
        selects.push(fields);
        return chain();
      },
    },
    getPool: () => ({}),
  };
});
// run-analysis pulls in the agent runtime at import time; none of it runs here.
vi.mock('@/lib/agent/run-manager', () => ({ executeRun: vi.fn() }));
vi.mock('@/lib/agent/run-admission', () => ({ admitRun: vi.fn(), notifyQueueChanged: vi.fn() }));
vi.mock('@/lib/warehouse/adapters/snowflake/resolve', () => ({ resolveWarehouse: vi.fn() }));

import { loadSessionArtifacts, MAX_SESSION_RUNS } from './session-artifacts';

const USER = '11111111-0000-4000-8000-000000000001';
const ORG = '00000000-0000-4000-8000-0000000000aa';
const SESSION = '3f8c1d2e-0000-4000-8000-000000000001';
const AUTH = { userId: USER, tokenId: 'tok-1', email: 'a@example.com', orgId: ORG } as never;
const NOT_FOUND = { error: 'that from_session_id does not exist or belongs to someone else. Use the Session ID printed at the end of a run_analysis result.' };

const plain = { id: SESSION, userId: USER, isBuilder: false, workflowId: null };
const sqlOf = (condition: SQL) => new PgDialect().sqlToQuery(condition);
const load = () => loadSessionArtifacts(SESSION, AUTH);

beforeEach(() => {
  rows = [];
  selects = [];
  wheres = [];
  orderBys = [];
  limits = [];
});

describe('access', () => {
  it("reads the session in the token's org only", async () => {
    rows = [[]];
    expect(await load()).toEqual(NOT_FOUND);
    const { sql, params } = sqlOf(wheres[0]);
    expect(sql).toContain('"org_id"');
    expect(params).toEqual([SESSION, ORG]);
  });

  it.each([
    ['another user', [[{ ...plain, userId: 'someone-else' }]]],
    ['a dashboard', [[plain], [{ id: 'd1' }], []]],
    ['a paper', [[plain], [], [{ id: 'p1' }]]],
    ['a workflow', [[{ ...plain, workflowId: 'wf-1' }], [], []]],
    ['a builder', [[{ ...plain, isBuilder: true }], [], []]],
  ])("answers a session of %s as it answers a missing one", async (_what, scripted) => {
    rows = scripted as unknown[][];
    expect(await load()).toEqual(NOT_FOUND);
  });

  it('refuses a session with no completed run by the caller, pointing at get_analysis_result', async () => {
    rows = [[plain], [], [], []];
    const result = await load();
    expect(result).toEqual({ error: expect.stringContaining('call get_analysis_result first') });
    const { sql, params } = sqlOf(wheres[3]);
    expect(sql).toMatch(/"user_id" = \$2 .*"status" = \$4/);
    expect(params).toEqual([SESSION, USER, ORG, 'completed']);
  });
});

describe('replies', () => {
  const first = new Date('2026-11-30T10:00:00Z');
  const second = new Date('2026-11-30T11:00:00Z');

  it("takes each completed run's reply by the time rule, and their charts and blocks by reply then creation", async () => {
    const artifact = { id: 'a1', type: 'chart', title: null, query: null, queryParams: null, connectionId: null };
    // Runs come newest first; replies are read oldest first.
    rows = [[plain], [], [], [{ startedAt: second }, { startedAt: null }, { startedAt: first }], [{ id: 'm1', content: 'x' }], [{ id: 'm2', content: 'y' }], [artifact]];
    expect(await load()).toMatchObject({ artifacts: [artifact], olderRunsLeftOut: false });

    // loadRunReply's read, once per claimed run: the first assistant message at or after it started, before the next run did.
    expect(sqlOf(wheres[4]).sql).toMatch(/"role" = \$2 and "app"\."messages"\."created_at" >= \$3 and not exists \(select 1 from "app"\."runs"/);
    expect(sqlOf(wheres[4]).params).toEqual([SESSION, 'assistant', first.toISOString(), SESSION, ORG, first.toISOString()]);
    expect(sqlOf(wheres[5]).params).toEqual([SESSION, 'assistant', second.toISOString(), SESSION, ORG, second.toISOString()]);

    const { sql, params } = sqlOf(wheres[6]);
    expect(sql).toContain('"message_id" in ($2, $3)');
    expect(params).toEqual([SESSION, 'm1', 'm2', 'chart', 'block']);
    expect(orderBys.at(-1)!.map((o) => sqlOf(o).sql)).toEqual(['"app"."messages"."created_at" asc', '"app"."artifacts"."created_at" asc']);
  });

  it('reads no artifacts when no run left a reply', async () => {
    rows = [[plain], [], [], [{ startedAt: first }], []];
    expect(await load()).toMatchObject({ artifacts: [] });
    expect(wheres).toHaveLength(5);
  });

  it("reads collaborators' replies only when asked: other users' completed runs, in the org, and of those the replies that saved a chart or block", async () => {
    rows = [[plain], [], [], [{ startedAt: first }], [{ id: 'm1', content: 'x' }], []];
    const result = await load();
    if ('error' in result) throw new Error(result.error);
    const before = wheres.length;
    const limitsBefore = limits.length;

    rows = [[{ startedAt: second }, { startedAt: null }], [{ id: 'm2', content: 'theirs' }], [{ messageId: 'm2' }, { messageId: null }]];
    expect(await result.collaboratorReplies()).toEqual(new Set(['m2']));
    const [others, reply, withBlocks] = wheres.slice(before).map(sqlOf);
    expect(others.sql).toMatch(/"user_id" <> \$2 .*"org_id" = \$3 .*"status" = \$4/);
    expect(others.params).toEqual([SESSION, USER, ORG, 'completed']);
    expect(limits[limitsBefore]).toBe(MAX_SESSION_RUNS);
    expect(reply.params).toEqual([SESSION, 'assistant', second.toISOString(), SESSION, ORG, second.toISOString()]);
    expect(withBlocks.params).toEqual([SESSION, 'm2', 'chart', 'block']);
  });

  it('reads no artifacts for collaborators when none of their runs left a reply', async () => {
    rows = [[plain], [], [], [{ startedAt: first }], [], []];
    const result = await load();
    if ('error' in result) throw new Error(result.error);
    rows = [[{ startedAt: second }], []];
    const before = wheres.length;
    expect(await result.collaboratorReplies()).toEqual(new Set());
    expect(wheres).toHaveLength(before + 2);
  });

  it('counts a reply two runs resolve to once', async () => {
    rows = [[plain], [], [], [{ startedAt: second }, { startedAt: first }], [{ id: 'm1', content: 'x' }], [{ id: 'm1', content: 'x' }], []];
    await load();
    expect(sqlOf(wheres[6]).params).toEqual([SESSION, 'm1', 'chart', 'block']);
  });
});

describe('bounds', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 30, 10, minute));

  it(`reads replies for the newest ${MAX_SESSION_RUNS} completed runs only, and says when older ones were left out`, async () => {
    const runs = Array.from({ length: MAX_SESSION_RUNS + 1 }, (_, i) => ({ startedAt: at(MAX_SESSION_RUNS - i) }));
    rows = [[plain], [], [], runs];
    const result = await load();
    expect(result).toMatchObject({ artifacts: [], olderRunsLeftOut: true });
    expect(sqlOf(orderBys[0][0]).sql).toBe('"app"."runs"."created_at" desc');
    // After the dashboard's and paper's limit(1).
    expect(limits[2]).toBe(MAX_SESSION_RUNS + 1);
    // One reply read per kept run, oldest first; the run past the cap (the oldest) is never read.
    const replyReads = wheres.slice(4);
    expect(replyReads).toHaveLength(MAX_SESSION_RUNS);
    expect(sqlOf(replyReads[0]).params[2]).toBe(at(1).toISOString());
    expect(replyReads.some((w) => sqlOf(w).params[2] === at(0).toISOString())).toBe(false);
  });

  it("doesn't say older runs were left out at the cap itself", async () => {
    rows = [[plain], [], [], Array.from({ length: MAX_SESSION_RUNS }, (_, i) => ({ startedAt: at(i) }))];
    expect(await load()).toMatchObject({ olderRunsLeftOut: false });
  });

  it("lists the artifacts without their data, and reads data for the ids asked, in this session only", async () => {
    rows = [[plain], [], [], [{ startedAt: at(0) }], [{ id: 'm1', content: 'x' }], [{ id: 'a1', messageId: 'm1', type: 'chart', title: null, query: null, queryParams: null, connectionId: null }]];
    const result = await load();
    if ('error' in result) throw new Error(result.error);
    expect(Object.keys(selects.at(-1)!)).toEqual(['id', 'messageId', 'type', 'title', 'query', 'queryParams', 'connectionId']);

    rows = [[{ id: 'a1', data: { type: 'bar' } }]];
    expect(await result.loadData(['a1', 'a2'])).toEqual(new Map([['a1', { type: 'bar' }]]));
    expect(Object.keys(selects.at(-1)!)).toEqual(['id', 'data']);
    const { sql, params } = sqlOf(wheres.at(-1)!);
    expect(sql).toMatch(/"session_id" = \$1 and "app"\."artifacts"\."id" in \(\$2, \$3\)/);
    expect(params).toEqual([SESSION, 'a1', 'a2']);

    const before = wheres.length;
    expect(await result.loadData([])).toEqual(new Map());
    expect(wheres).toHaveLength(before);
  });
});
