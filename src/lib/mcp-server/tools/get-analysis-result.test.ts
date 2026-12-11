import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

/**
 * Rows each successive `db.select()` should resolve to, in query order. The
 * tool's reads are sequential, so a queue is enough to script a scenario
 * without a database — and cheaper than one, which is the whole point of the
 * tool under test.
 */
let rows: unknown[][] = [];

/** Every condition passed to `.where()`, so a test can assert on the predicate. */
let wheres: SQL[] = [];

vi.mock('@/lib/db', () => {
  const chain = () => {
    const q: Record<string, unknown> = {};
    for (const method of ['from', 'orderBy', 'limit']) q[method] = () => q;
    q.where = (condition: SQL) => {
      wheres.push(condition);
      return q;
    };
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(rows.shift() ?? []).then(resolve, reject);
    return q;
  };
  return { db: { select: chain }, getPool: () => ({}) };
});
// get-analysis-result imports from run-analysis, which pulls in the agent
// runtime at import time. None of it runs on this path.
vi.mock('@/lib/agent/run-manager', () => ({ executeRun: vi.fn() }));
vi.mock('@/lib/agent/run-admission', () => ({ admitRun: vi.fn(), notifyQueueChanged: vi.fn() }));
vi.mock('@/lib/warehouse/adapters/snowflake/resolve', () => ({
  resolveWarehouse: vi.fn(),
}));

import { getAnalysisResult } from './get-analysis-result';

const USER = '11111111-0000-4000-8000-000000000001';
const SESSION = '3f8c1d2e-0000-4000-8000-000000000001';
const RUN = '9a9a9a9a-0000-4000-8000-000000000001';
const MESSAGE = '7c7c7c7c-0000-4000-8000-000000000001';
const BASE = 'https://pr-183.preview.example.com';
const LINK = `${BASE}/chat/${SESSION}`;

const ORG = '00000000-0000-4000-8000-0000000000aa';
const AUTH = { userId: USER, tokenId: 'tok-1', email: 'a@example.com', orgId: ORG } as never;

const RUN_CREATED = new Date('2026-08-24T10:00:00Z');
/**
 * When executeRun claimed the run — later than its createdAt, and the anchor
 * the answer read is supposed to use.
 */
const RUN_CLAIMED = new Date('2026-08-24T10:00:30Z');
const AFTER_RUN = new Date('2026-08-24T10:04:00Z');
const BEFORE_RUN = new Date('2026-08-24T09:00:00Z');

const plainSession = { id: SESSION, userId: USER, isBuilder: false, workflowId: null };

const run = (
  status: string,
  { error = null as string | null, startedAt = RUN_CLAIMED as Date | null } = {},
) => ({ id: RUN, status, error, createdAt: RUN_CREATED, startedAt });

interface Scenario {
  session?: unknown;
  dashboard?: unknown;
  run?: { startedAt: Date | null } & Record<string, unknown>;
  answer?: string;
  answerAt?: Date;
}

/**
 * Scripts the tool's reads: session → dashboard → run → answer. The answer is
 * one query either way; only the row shape differs, because the time-bounded
 * fallback compares the row's own createdAt against the run.
 */
const scenario = (opts: Scenario) => {
  rows = [
    opts.session ? [opts.session] : [],
    opts.dashboard ? [opts.dashboard] : [],
    opts.run ? [opts.run] : [],
  ];

  if (opts.run?.startedAt) {
    rows.push(opts.answer ? [{ content: opts.answer }] : []);
  } else {
    rows.push(opts.answer ? [{ content: opts.answer, createdAt: opts.answerAt ?? AFTER_RUN }] : []);
  }
};

const call = () => getAnalysisResult({ session_id: SESSION }, AUTH, BASE);

const sqlOf = (condition: SQL) => new PgDialect().sqlToQuery(condition);

beforeEach(() => {
  rows = [];
  wheres = [];
});

// session_id arrives from the model, so none of these may be taken on trust.
describe('ownership and session shape', () => {
  it('refuses a session id that does not exist', async () => {
    scenario({});
    const result = await call();

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/does not exist or belongs to someone else/);
    expect(result.sessionId).toBeNull();
  });

  it("refuses another user's session", async () => {
    scenario({ session: { ...plainSession, userId: 'someone-else' } });
    const result = await call();

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/does not exist or belongs to someone else/);
  });

  // Same wording as a genuine miss: distinguishing them would confirm that an
  // id the caller was never given is a real session.
  it('refuses a dashboard-backed session without revealing that it exists', async () => {
    scenario({ session: plainSession, dashboard: { id: 'dash-1' } });
    const result = await call();

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/does not exist or belongs to someone else/);
    expect(result.text).not.toMatch(/dashboard/i);
  });

  it('refuses a workflow session', async () => {
    scenario({ session: { ...plainSession, workflowId: 'wf-1' } });
    expect((await call()).isError).toBe(true);
  });

  it('refuses a builder session', async () => {
    scenario({ session: { ...plainSession, isBuilder: true } });
    expect((await call()).isError).toBe(true);
  });
});

/**
 * Owning a session does not make the caller the only person running analyses
 * in it: session_members carries editors, and /api/chat auto-admits any signed-in
 * user as an editor on a public session. Reading "the newest run" unscoped would
 * report a stranger's status and hand their answer back as this caller's result.
 */
describe('runs are scoped to the caller', () => {
  it('filters the run lookup by user id, not just session id', async () => {
    scenario({ session: plainSession, run: run('running') });
    await call();

    // sessions, dashboards, runs — the third predicate is the one under test.
    const { sql, params } = sqlOf(wheres[2]);

    expect(sql).toContain('"user_id"');
    expect(sql).toContain('"session_id"');
    expect(params).toContain(USER);
  });

  // A session in another org must read exactly like a missing one.
  it("filters the session, dashboard and run lookups by the token's org", async () => {
    scenario({ session: plainSession, run: run('running') });
    await call();

    for (const where of wheres.slice(0, 3)) {
      const { sql, params } = sqlOf(where);
      expect(sql).toContain('"org_id" = $');
      expect(params).toContain(ORG);
    }
  });

  it('reports no analysis when the session has runs but none of them are the caller\'s', async () => {
    scenario({ session: plainSession });
    const result = await call();

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/You have not run an analysis/);
    expect(result.status).toBeNull();
  });
});

describe('an analysis that has not finished', () => {
  // The gap this tool exists to close: run_analysis timed out, the run is still
  // going, and the caller needs an answer that is not "start it again".
  it('reports a running analysis as in progress rather than as an error', async () => {
    scenario({ session: plainSession, run: run('running') });
    const result = await call();

    expect(result.isError).toBe(false);
    expect(result.status).toBe('running');
    expect(result.text).toMatch(/still running/);
    expect(result.text).toContain(LINK);
  });

  it('tells the caller to poll this tool, not to re-run the analysis', async () => {
    scenario({ session: plainSession, run: run('running') });
    const result = await call();

    expect(result.text).toContain(`get_analysis_result again with session_id="${SESSION}"`);
    expect(result.text).toMatch(/Do NOT call run_analysis/);
  });

  it('distinguishes a run still waiting for its turn from one executing', async () => {
    scenario({ session: plainSession, run: run('queued') });
    const result = await call();

    expect(result.text).toMatch(/waiting to start \(queued\)/);
    expect(result.isError).toBe(false);
  });
});

describe('a finished analysis', () => {
  it('returns the answer with the session footer', async () => {
    scenario({
      session: plainSession,
      run: run('completed'),
      answer: 'Signups were 12,400 over the last 6 months.',
    });
    const result = await call();

    expect(result.isError).toBe(false);
    expect(result.text).toContain('Signups were 12,400 over the last 6 months.');
    expect(result.text).toContain(`Session ID: ${SESSION}`);
    expect(result.text).toContain(LINK);
  });

  /**
   * The queued cross-wire this anchor exists to prevent. Call B's question is
   * saved *before* admission queues it, which it only does because run A is
   * still running — so A's answer is written after B's question, and a read
   * bounded by that question returns A's answer as B's. B's `startedAt` is
   * stamped only once A has finished writing, so it cannot pick A up.
   *
   * `messages` has no run_id, so the predicate is the only thing that can be
   * asserted here: the scripted rows cannot model ordering.
   */
  it("anchors the answer read to the run's claim time, not its question", async () => {
    scenario({ session: plainSession, run: run('completed'), answer: 'An answer.' });
    await call();

    // sessions, dashboards, runs, then the answer read.
    const { sql, params } = sqlOf(wheres[3]);

    expect(sql).toContain('"created_at" >=');
    expect(params.map((p) => new Date(p as string).getTime())).toContain(RUN_CLAIMED.getTime());
    expect(params).not.toContain(MESSAGE);
  });

  // A run that ended without a reply must not take the next run's, which may
  // be a collaborator's: the read stops where the session's next run (anyone's) started.
  it("bounds the answer read by the session's next run, whoever started it", async () => {
    scenario({ session: plainSession, run: run('completed'), answer: 'An answer.' });
    await call();

    const { sql, params } = sqlOf(wheres[3]);

    expect(sql).toMatch(/not exists \(select 1 from "app"\."runs" where \("app"\."runs"\."session_id" = \$\d+ and "app"\."runs"\."org_id" = \$\d+ and "app"\."runs"\."started_at" > \$\d+ and "app"\."runs"\."started_at" <= "app"\."messages"\."created_at"\)\)/);
    // Every run in the session, not only the caller's.
    expect(params).not.toContain(USER);
    expect(params.filter((p) => new Date(p as string).getTime() === RUN_CLAIMED.getTime())).toHaveLength(2);
  });

  it('reports no written answer when nothing was written after the run started', async () => {
    scenario({ session: plainSession, run: run('completed') });
    const result = await call();

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/could not be matched to this run/);
  });

  // runs.started_at is null until executeRun claims the run, so the
  // time-bounded read still has to work — and still has to refuse an answer
  // that predates the run.
  it('falls back to a time bound when the run was never claimed', async () => {
    scenario({
      session: plainSession,
      run: run('completed', { startedAt: null }),
      answer: 'A timely answer.',
    });
    const result = await call();

    expect(result.isError).toBe(false);
    expect(result.text).toContain('A timely answer.');
  });

  it('does not pass off an answer written before this run as its result', async () => {
    scenario({
      session: plainSession,
      run: run('completed', { startedAt: null }),
      answer: 'An answer from an earlier turn.',
      answerAt: BEFORE_RUN,
    });
    const result = await call();

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/could not be matched to this run/);
    expect(result.text).not.toContain('An answer from an earlier turn.');
  });

  it('surfaces the failure reason for a failed run', async () => {
    scenario({
      session: plainSession,
      run: run('failed', { error: 'Snowflake connection refused' }),
    });
    const result = await call();

    expect(result.isError).toBe(true);
    expect(result.text).toContain('Snowflake connection refused');
    expect(result.text).toContain(LINK);
  });

  // runs.error is an unbounded text column and this branch skips formatResult,
  // so without a cap a failure returns more context than a success may.
  it('truncates a runaway error instead of dumping it into the context', async () => {
    scenario({
      session: plainSession,
      run: run('failed', { error: 'x'.repeat(50_000) }),
    });
    const result = await call();

    expect(result.text.length).toBeLessThan(1500);
    expect(result.text).toContain('[truncated]');
  });

  it('reports a cancelled run', async () => {
    scenario({ session: plainSession, run: run('cancelled') });
    const result = await call();

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/cancelled/);
  });
});
