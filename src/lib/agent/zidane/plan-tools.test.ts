import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolContext } from 'zidane';
import type { SessionPlan } from '@/lib/plans/types';
import type { ToolSideEffect } from './tools';

// The plan tools write through the store; mocked here, so these tests pin what
// the tools send it, what they emit and what the model reads back.
const plan = (over: Partial<SessionPlan> = {}): SessionPlan => ({
  id: 'p1',
  sessionId: 'sess',
  purpose: 'Why did ARR dip?',
  steps: [
    { id: 's1', title: 'Find tables', status: 'pending' },
    { id: 's2', title: 'Trend', status: 'pending' },
  ],
  version: 1,
  updatedBy: 'agent',
  updatedAt: '2026-11-13T00:00:00.000Z',
  ...over,
});
const store = vi.hoisted(() => ({
  createPlan: vi.fn(),
  updatePlanStep: vi.fn(),
  revisePlan: vi.fn(),
}));
vi.mock('@/lib/plans/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/plans/store')>()),
  ...store,
}));
vi.mock('@/lib/db', () => ({ db: {}, getPool: () => ({}) }));

const { buildZidaneToolMap, buildSubagentToolMap } = await import('./tools');
const { PlanInputError } = await import('@/lib/plans/ops');
const { PlanRevisionConflictError } = await import('@/lib/plans/store');

let effects: ToolSideEffect[];
let artifacts: string[];
const call = (id = 'c1') => ({ callId: id }) as ToolContext;
function tools(withPlan = true) {
  return buildZidaneToolMap([], {
    userId: 'u1',
    runId: 'r1',
    orgId: 'org-a',
    connectors: { config: undefined, deploymentEnv: true, secrets: async () => '', enabled: new Set() },
    snowflakeConn: null,
    includeMemoryTool: false,
    includeAskUserTool: true,
    ...(withPlan && { plan: { sessionId: 'sess', replyMessageId: 'reply-1', artifactIds: () => artifacts, seen: { version: 4 } } }),
    onSideEffect: async (e) => {
      effects.push(e);
    },
  });
}

beforeEach(() => {
  effects = [];
  artifacts = [];
  store.createPlan.mockReset().mockResolvedValue(plan());
  store.updatePlanStep.mockReset().mockResolvedValue(plan({ version: 2 }));
  store.revisePlan.mockReset().mockResolvedValue(plan({ version: 3 }));
});

describe('plan tools', () => {
  it('are only built with a plan context, and never reach sub-agents', () => {
    expect(Object.keys(tools(false)).filter((n) => n.includes('plan'))).toEqual([]);
    const map = tools();
    expect(Object.keys(map)).toEqual(expect.arrayContaining(['create_plan', 'update_plan_step', 'revise_plan']));
    for (const n of ['create_plan', 'update_plan_step', 'revise_plan']) {
      expect(map[n].isConcurrencySafe).toBeUndefined();
    }
    expect(Object.keys(buildSubagentToolMap(map))).toEqual([]);
  });

  it('create_plan writes the plan for the session and org, emits it, and returns it rendered', async () => {
    const out = await tools().create_plan.execute({ purpose: 'Why did ARR dip?', steps: [{ title: 'Find tables' }, { title: 'Trend' }] }, call());
    expect(store.createPlan).toHaveBeenCalledWith(
      'sess',
      'org-a',
      { purpose: 'Why did ARR dip?', steps: [{ title: 'Find tables' }, { title: 'Trend' }] },
      'agent',
    );
    expect(out).toContain('Purpose: Why did ARR dip?');
    expect(out).toContain('[ ] s2: Trend');
    expect(effects).toEqual([
      { type: 'plan', plan: plan() },
      { type: 'tool_result', toolName: 'create_plan', callId: 'c1', toolResult: out, isError: false },
    ]);
  });

  it('refuses invalid input without writing', async () => {
    await expect(tools().create_plan.execute({ purpose: 'p', steps: [] }, call())).rejects.toThrow(/^Error: Invalid input: steps/);
    expect(store.createPlan).not.toHaveBeenCalled();
    expect(effects).toEqual([expect.objectContaining({ type: 'tool_result', isError: true })]);
  });

  it('update_plan_step links the charts made while the step ran, and the reply, when it is done', async () => {
    const map = tools();
    artifacts = ['a0'];
    await map.update_plan_step.execute({ step_id: 's1', status: 'in_progress' }, call('c1'));
    expect(store.updatePlanStep).toHaveBeenLastCalledWith('sess', 'org-a', { stepId: 's1', status: 'in_progress', note: undefined });
    artifacts = ['a0', 'a1', 'a2'];
    await map.update_plan_step.execute({ step_id: 's1', status: 'done', note: 'fact_arr' }, call('c2'));
    expect(store.updatePlanStep).toHaveBeenLastCalledWith('sess', 'org-a', {
      stepId: 's1',
      status: 'done',
      note: 'fact_arr',
      artifactIds: ['a1', 'a2'],
      messageId: 'reply-1',
    });
    // A step finished without being started gets what was made since the last one finished.
    artifacts = ['a0', 'a1', 'a2', 'a3'];
    await map.update_plan_step.execute({ step_id: 's2', status: 'done' }, call('c3'));
    expect(store.updatePlanStep).toHaveBeenLastCalledWith('sess', 'org-a', expect.objectContaining({ artifactIds: ['a3'] }));
    expect(effects.filter((e) => e.type === 'plan')).toHaveLength(3);
  });

  it('a skipped step links nothing', async () => {
    artifacts = ['a1'];
    await tools().update_plan_step.execute({ step_id: 's1', status: 'skipped' }, call());
    expect(store.updatePlanStep).toHaveBeenLastCalledWith('sess', 'org-a', { stepId: 's1', status: 'skipped', note: undefined });
  });

  it('returns a store refusal to the model as an error', async () => {
    store.updatePlanStep.mockRejectedValue(new PlanInputError('No step "s9" in the plan. Step ids: s1, s2.'));
    await expect(tools().update_plan_step.execute({ step_id: 's9', status: 'done' }, call())).rejects.toHaveProperty(
      'message',
      'Error: No step "s9" in the plan. Step ids: s1, s2.',
    );
    expect(effects).toEqual([expect.objectContaining({ type: 'tool_result', toolName: 'update_plan_step', isError: true })]);
  });

  it('revise_plan passes the steps, ids kept, and returns the new plan', async () => {
    const out = await tools().revise_plan.execute(
      { steps: [{ id: 's2', title: 'Trend' }, { title: 'Outliers' }] },
      call(),
    );
    expect(store.revisePlan).toHaveBeenCalledWith(
      'sess',
      'org-a',
      { steps: [{ id: 's2', title: 'Trend' }, { title: 'Outliers' }] },
      4,
    );
    expect(out).toContain('v3');
    expect(effects[0]).toEqual({ type: 'plan', plan: plan({ version: 3 }) });
  });

  it('revise_plan tracks the newest plan the model has seen', async () => {
    const map = tools();
    // Seen from the prompt: v4. A tool result then shows v6.
    store.updatePlanStep.mockResolvedValue(plan({ version: 6 }));
    await map.update_plan_step.execute({ step_id: 's1', status: 'in_progress' }, call('c1'));
    await map.revise_plan.execute({ steps: [{ id: 's1', title: 'a' }] }, call('c2'));
    expect(store.revisePlan).toHaveBeenLastCalledWith('sess', 'org-a', expect.anything(), 6);
    // A refusal over a user's edit shows the current plan, so the next try is made from it.
    store.revisePlan.mockRejectedValueOnce(new PlanRevisionConflictError(plan({ version: 9, updatedBy: 'u1' }), 6));
    await expect(map.revise_plan.execute({ steps: [{ id: 's1', title: 'a' }] }, call('c3'))).rejects.toThrow(
      /^Error: The user edited the plan since you last saw it \(v6 -> v9\)/,
    );
    await map.revise_plan.execute({ steps: [{ id: 's1', title: 'a' }] }, call('c4'));
    expect(store.revisePlan).toHaveBeenLastCalledWith('sess', 'org-a', expect.anything(), 9);
  });
});
