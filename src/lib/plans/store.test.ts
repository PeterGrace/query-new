import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName, type SQL, type Table } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

/**
 * The plan store over a mocked DB: each call is recorded with its WHERE
 * rendered to SQL (so org scoping and the version check are visible), and
 * resolves to the next queued rows.
 */

interface Call {
  op: 'select' | 'insert' | 'update';
  table?: string;
  values?: Record<string, unknown>;
  set?: Record<string, unknown>;
  where?: { sql: string; params: unknown[] };
  conflict?: { setWhere?: { sql: string; params: unknown[] } };
}
const calls: Call[] = [];
const results: unknown[][] = [];
const dialect = new PgDialect();
const render = (cond: SQL) => {
  const q = dialect.sqlToQuery(cond);
  return { sql: q.sql, params: q.params };
};

function chain(call: Call): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(results.shift() ?? []);
      if (prop === 'from') return (t: Table) => ((call.table = getTableName(t)), proxy);
      if (prop === 'where') return (cond: SQL) => ((call.where = render(cond)), proxy);
      if (prop === 'set') return (set: Record<string, unknown>) => ((call.set = set), proxy);
      if (prop === 'values') return (values: Record<string, unknown>) => ((call.values = values), proxy);
      if (prop === 'onConflictDoUpdate')
        return (cfg: { setWhere?: SQL }) => ((call.conflict = { setWhere: cfg.setWhere && render(cfg.setWhere) }), proxy);
      return () => proxy;
    },
  });
  return proxy;
}
vi.mock('@/lib/db', () => ({
  db: {
    select: () => {
      const call: Call = { op: 'select' };
      calls.push(call);
      return chain(call);
    },
    insert: (t: Table) => {
      const call: Call = { op: 'insert', table: getTableName(t) };
      calls.push(call);
      return chain(call);
    },
    update: (t: Table) => {
      const call: Call = { op: 'update', table: getTableName(t) };
      calls.push(call);
      return chain(call);
    },
  },
}));

const { clearRunLinks, createPlan, editPlan, getPlan, PlanConflictError, PlanNotFoundError, PlanRevisionConflictError, revisePlan, updatePlanStep } =
  await import('./store');
const { PlanInputError } = await import('./ops');

const ORG = 'org-a';
const row = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  orgId: ORG,
  sessionId: 'sess',
  purpose: 'Why did ARR dip?',
  steps: [
    { id: 's1', title: 'Find tables', status: 'done' },
    { id: 's2', title: 'Trend', status: 'pending' },
  ],
  version: 4,
  updatedBy: 'agent',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  updatedAt: new Date('2026-11-02T00:00:00Z'),
  ...over,
});

beforeEach(() => {
  calls.length = 0;
  results.length = 0;
});

describe('getPlan', () => {
  it('reads by session and org', async () => {
    results.push([row()]);
    const plan = await getPlan('sess', ORG);
    expect(plan).toMatchObject({ id: 'p1', version: 4, updatedAt: '2026-11-02T00:00:00.000Z' });
    expect(calls[0].table).toBe('session_plans');
    expect(calls[0].where?.sql).toBe('("app"."session_plans"."session_id" = $1 and "app"."session_plans"."org_id" = $2)');
    expect(calls[0].where?.params).toEqual(['sess', ORG]);
  });

  it('is null when the session has none (or it is in another org)', async () => {
    expect(await getPlan('sess', 'org-b')).toBeNull();
    expect(calls[0].where?.params).toEqual(['sess', 'org-b']);
  });
});

describe('createPlan', () => {
  it('inserts with the org and numbered steps, replacing an earlier plan within the org only', async () => {
    results.push([row({ version: 1 })]);
    await createPlan('sess', ORG, { purpose: 'Why?', steps: [{ title: 'a' }, { title: 'b' }] }, 'agent');
    expect(calls[0]).toMatchObject({
      op: 'insert',
      values: {
        orgId: ORG,
        sessionId: 'sess',
        purpose: 'Why?',
        version: 1,
        updatedBy: 'agent',
        steps: [
          { id: 's1', title: 'a', status: 'pending' },
          { id: 's2', title: 'b', status: 'pending' },
        ],
      },
    });
    expect(calls[0].conflict?.setWhere?.params).toEqual([ORG]);
  });

  it('fails when the conflicting plan is in another org (nothing returned)', async () => {
    await expect(createPlan('sess', ORG, { purpose: 'Why?', steps: [{ title: 'a' }] }, 'agent')).rejects.toBeInstanceOf(PlanNotFoundError);
  });
});

describe('agent writes', () => {
  it('update the latest copy with a version check, scoped to the org', async () => {
    results.push([row()], [row({ version: 5 })]);
    await updatePlanStep('sess', ORG, { stepId: 's2', status: 'in_progress' });
    const update = calls[1];
    expect(update.op).toBe('update');
    expect(update.set).toMatchObject({ version: 5, updatedBy: 'agent' });
    expect((update.set?.steps as Array<{ status: string }>)[1].status).toBe('in_progress');
    expect(update.where?.sql).toBe(
      '("app"."session_plans"."session_id" = $1 and "app"."session_plans"."org_id" = $2 and "app"."session_plans"."version" = $3)',
    );
    expect(update.where?.params).toEqual(['sess', ORG, 4]);
  });

  it('retry on a concurrent write, then give up with a conflict', async () => {
    // read v4, write lost; read v5, write lost; read v6, write lost; final read.
    results.push([row()], [], [row({ version: 5 })], [], [row({ version: 6 })], [], [row({ version: 7 })]);
    const err = await revisePlan('sess', ORG, { steps: [{ id: 's1', title: 'x' }] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlanConflictError);
    expect((err as InstanceType<typeof PlanConflictError>).current?.version).toBe(7);
    expect(calls.filter((c) => c.op === 'update').map((c) => c.where?.params[2])).toEqual([4, 5, 6]);
  });

  it('succeed on the retry after one lost race', async () => {
    results.push([row()], [], [row({ version: 5 })], [row({ version: 6 })]);
    const plan = await updatePlanStep('sess', ORG, { stepId: 's2', status: 'done' });
    expect(plan.version).toBe(6);
  });

  it('report a bad step id without writing', async () => {
    results.push([row()]);
    await expect(updatePlanStep('sess', ORG, { stepId: 's9', status: 'done' })).rejects.toBeInstanceOf(PlanInputError);
    expect(calls.map((c) => c.op)).toEqual(['select']);
  });

  it('need a plan', async () => {
    await expect(updatePlanStep('sess', ORG, { stepId: 's1', status: 'done' })).rejects.toBeInstanceOf(PlanNotFoundError);
  });
});

describe('editPlan (user edits)', () => {
  it('writes against the version the user saw and records who edited', async () => {
    results.push([row()], [row({ version: 5, purpose: 'New', updatedBy: 'u1' })]);
    const { before, after } = await editPlan('sess', ORG, { version: 4, purpose: 'New' }, 'u1');
    expect(before.version).toBe(4);
    expect(after.version).toBe(5);
    expect(calls[1].set).toMatchObject({ purpose: 'New', version: 5, updatedBy: 'u1' });
    expect(calls[1].where?.params).toEqual(['sess', ORG, 4]);
  });

  it('refuses a stale version without writing', async () => {
    results.push([row({ version: 6 })]);
    const err = await editPlan('sess', ORG, { version: 4, purpose: 'New' }, 'u1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlanConflictError);
    expect((err as InstanceType<typeof PlanConflictError>).current?.version).toBe(6);
    expect(calls.map((c) => c.op)).toEqual(['select']);
  });

  it('refuses when a write lands between the read and the update', async () => {
    results.push([row()], [], [row({ version: 5 })]);
    await expect(editPlan('sess', ORG, { version: 4, purpose: 'New' }, 'u1')).rejects.toBeInstanceOf(PlanConflictError);
  });
});

describe('revisePlan over a user edit', () => {
  const userEdited = () =>
    row({
      version: 6,
      updatedBy: 'u1',
      steps: [
        { id: 's1', title: 'Find tables', status: 'done' },
        { id: 's2', title: 'Trend', status: 'pending' },
        { id: 's3', title: 'Added by the user', status: 'pending' },
      ],
    });

  it('is refused, with the current plan, when a user edited it since the agent saw it', async () => {
    results.push([userEdited()]);
    const err = await revisePlan('sess', ORG, { steps: [{ id: 's1', title: 'Find tables' }, { id: 's2', title: 'Trend' }] }, 4).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(PlanRevisionConflictError);
    expect((err as Error).message).toMatch(/v4 -> v6/);
    expect((err as Error).message).toContain('[ ] s3: Added by the user');
    expect(calls.map((c) => c.op)).toEqual(['select']);
  });

  it('goes through once the agent has seen the edit', async () => {
    results.push([userEdited()], [row({ version: 7 })]);
    await revisePlan('sess', ORG, { steps: [{ id: 's3', title: 'Added by the user' }] }, 6);
    expect(calls[1].op).toBe('update');
  });

  it("goes through over the agent's own newer writes", async () => {
    results.push([row({ version: 6, updatedBy: 'agent' })], [row({ version: 7 })]);
    await revisePlan('sess', ORG, { steps: [{ id: 's1', title: 'x' }] }, 4);
    expect(calls[1].op).toBe('update');
  });
});

describe('clearRunLinks (the run ended without saving its reply)', () => {
  it("removes a done step's links to the run's reply and charts in one write", async () => {
    results.push(
      [row({ steps: [{ id: 's1', title: 'Find tables', status: 'done', artifactIds: ['a1'], messageId: 'reply-1' }] })],
      [row({ version: 5 })],
    );
    const plan = await clearRunLinks('sess', ORG, { messageId: 'reply-1', artifactIds: ['a1'] });
    expect(plan?.version).toBe(5);
    expect(calls[1].set).toMatchObject({ version: 5, updatedBy: 'agent', steps: [{ id: 's1', title: 'Find tables', status: 'done' }] });
    expect(calls[1].where?.params).toEqual(['sess', ORG, 4]);
  });

  it('writes nothing when no step links to the run, or there is no plan', async () => {
    results.push([row()]);
    expect(await clearRunLinks('sess', ORG, { messageId: 'reply-1', artifactIds: [] })).toBeNull();
    expect(await clearRunLinks('sess', ORG, { messageId: 'reply-1', artifactIds: [] })).toBeNull();
    expect(calls.map((c) => c.op)).toEqual(['select', 'select']);
  });
});
