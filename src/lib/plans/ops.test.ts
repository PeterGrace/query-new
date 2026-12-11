import { describe, expect, it } from 'vitest';
import {
  applyRevision,
  applyStepUpdate,
  applyUserSteps,
  describeChanges,
  stripLinks,
  stripMissingLinks,
  newSteps,
  nextStepId,
  PlanInputError,
} from './ops';
import {
  createPlanSchema,
  MAX_PLAN_STEPS,
  MAX_PURPOSE_CHARS,
  MAX_STEP_ARTIFACTS,
  MAX_STEP_NOTE_CHARS,
  MAX_STEP_TITLE_CHARS,
  planEditSchema,
  planProgress,
  renderPlan,
  revisePlanSchema,
  updateStepSchema,
  type PlanStep,
} from './types';

const steps = (): PlanStep[] => [
  { id: 's1', title: 'Find the tables', status: 'done', note: 'fact_arr', artifactIds: ['a1'], messageId: 'm1' },
  { id: 's2', title: 'Trend by month', status: 'in_progress' },
  { id: 's3', title: 'Break down by plan', status: 'pending' },
];

describe('step ids', () => {
  it('numbers new plans from s1 and new steps past the highest id in use', () => {
    expect(newSteps([{ title: 'a' }, { title: 'b' }]).map((s) => s.id)).toEqual(['s1', 's2']);
    expect(nextStepId([{ id: 's1' }, { id: 's7' }, { id: 'custom' }])).toBe('s8');
    expect(nextStepId([])).toBe('s1');
  });
});

describe('applyStepUpdate', () => {
  it('sets the status and note, and leaves the input alone', () => {
    const before = steps();
    const after = applyStepUpdate(before, { stepId: 's2', status: 'done', note: 'ARR up 4% MoM' });
    expect(after[1]).toEqual({ id: 's2', title: 'Trend by month', status: 'done', note: 'ARR up 4% MoM' });
    expect(before[1].status).toBe('in_progress');
  });

  it('clears the note with an empty one and keeps it when none is given', () => {
    expect(applyStepUpdate(steps(), { stepId: 's1', status: 'done', note: '' })[0].note).toBeUndefined();
    expect(applyStepUpdate(steps(), { stepId: 's1', status: 'done' })[0].note).toBe('fact_arr');
  });

  it('appends artifact links, deduped and capped to the newest', () => {
    const many = Array.from({ length: MAX_STEP_ARTIFACTS + 2 }, (_, i) => `n${i}`);
    const out = applyStepUpdate(steps(), { stepId: 's1', status: 'done', artifactIds: ['a1', ...many], messageId: 'm2' })[0];
    expect(out.artifactIds).toHaveLength(MAX_STEP_ARTIFACTS);
    expect(out.artifactIds?.at(-1)).toBe(`n${MAX_STEP_ARTIFACTS + 1}`);
    expect(out.messageId).toBe('m2');
  });

  it('refuses an unknown step, naming the real ids', () => {
    expect(() => applyStepUpdate(steps(), { stepId: 's9', status: 'done' })).toThrow(PlanInputError);
    expect(() => applyStepUpdate(steps(), { stepId: 's9', status: 'done' })).toThrow(/s1, s2, s3/);
  });
});

describe('applyRevision', () => {
  it('keeps kept steps whole, adds new ones with fresh ids, drops the rest, in the new order', () => {
    const out = applyRevision(steps(), [
      { id: 's3', title: 'Break down by plan and region' },
      { title: 'Check the outliers' },
      { id: 's1', title: 'Find the tables' },
    ]);
    expect(out).toEqual([
      { id: 's3', title: 'Break down by plan and region', status: 'pending' },
      { id: 's4', title: 'Check the outliers', status: 'pending' },
      { id: 's1', title: 'Find the tables', status: 'done', note: 'fact_arr', artifactIds: ['a1'], messageId: 'm1' },
    ]);
  });

  it('applies a status given with a kept step', () => {
    expect(applyRevision(steps(), [{ id: 's2', title: 'Trend', status: 'skipped' }])[0].status).toBe('skipped');
  });

  it('refuses ids the plan does not have', () => {
    expect(() => applyRevision(steps(), [{ id: 's8', title: 'x' }])).toThrow(/Unknown step id\(s\): s8/);
  });
});

describe('applyUserSteps', () => {
  it('takes the user list as the new order, keeping the agent links', () => {
    const out = applyUserSteps(steps(), [
      { id: 's1', title: 'Find tables', status: 'done' },
      { title: 'New step', status: 'pending' },
      { id: 's3', title: 'Break down by plan', status: 'skipped' },
    ]);
    expect(out).toEqual([
      { id: 's1', title: 'Find tables', status: 'done', note: 'fact_arr', artifactIds: ['a1'], messageId: 'm1' },
      { id: 's4', title: 'New step', status: 'pending' },
      { id: 's3', title: 'Break down by plan', status: 'skipped' },
    ]);
  });

  it("keeps a step's current status and note unless the edit carries them", () => {
    const out = applyUserSteps(steps(), [
      { id: 's1', title: 'Find the ARR tables' },
      { id: 's2', title: 'Trend by month' },
      { title: 'New step' },
    ]);
    expect(out.map((s) => s.status)).toEqual(['done', 'in_progress', 'pending']);
    expect(out[0].note).toBe('fact_arr');
  });

  it('refuses a stale id', () => {
    expect(() => applyUserSteps(steps(), [{ id: 'zz', title: 'x', status: 'pending' }])).toThrow(PlanInputError);
  });
});

describe('describeChanges', () => {
  it('lists what a user edit changed', () => {
    const before = { purpose: 'Why did ARR dip?', steps: steps() };
    const after = {
      purpose: 'Why did ARR dip in EMEA?',
      steps: [
        { ...steps()[2], status: 'skipped' as const },
        { ...steps()[0], title: 'Find tables' },
        { id: 's4', title: 'Regional split', status: 'pending' as const },
      ],
    };
    expect(describeChanges(before, after)).toEqual([
      'Purpose is now: Why did ARR dip in EMEA?',
      'Removed s2: Trend by month',
      'Marked s3 skipped',
      'Renamed s1: Find tables',
      'Added s4: Regional split',
      'Reordered the steps',
    ]);
  });
});

describe('renderPlan', () => {
  it('shows the purpose, progress and each step compactly', () => {
    expect(renderPlan({ purpose: 'Why did ARR dip?', steps: steps(), version: 3 })).toBe(
      [
        'Purpose: Why did ARR dip?',
        'Progress: 1/3 (v3; [ ] pending, [~] in progress, [x] done, [-] skipped)',
        '[x] s1: Find the tables — fact_arr',
        '[~] s2: Trend by month',
        '[ ] s3: Break down by plan',
      ].join('\n'),
    );
  });

  it('counts skipped steps as settled', () => {
    expect(planProgress([...steps(), { id: 's4', title: 'x', status: 'skipped' }])).toEqual({ done: 2, total: 4 });
  });
});

describe('caps', () => {
  it('limits steps, purpose, titles and notes', () => {
    const titles = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Step ${i}` }));
    expect(createPlanSchema.safeParse({ purpose: 'p', steps: titles(MAX_PLAN_STEPS) }).success).toBe(true);
    expect(createPlanSchema.safeParse({ purpose: 'p', steps: titles(MAX_PLAN_STEPS + 1) }).success).toBe(false);
    expect(createPlanSchema.safeParse({ purpose: 'p', steps: [] }).success).toBe(false);
    expect(createPlanSchema.safeParse({ purpose: 'x'.repeat(MAX_PURPOSE_CHARS + 1), steps: titles(1) }).success).toBe(false);
    expect(createPlanSchema.safeParse({ purpose: '  ', steps: titles(1) }).success).toBe(false);
    expect(createPlanSchema.safeParse({ purpose: 'p', steps: [{ title: 'x'.repeat(MAX_STEP_TITLE_CHARS + 1) }] }).success).toBe(false);
    expect(updateStepSchema.safeParse({ step_id: 's1', status: 'done', note: 'x'.repeat(MAX_STEP_NOTE_CHARS + 1) }).success).toBe(false);
    expect(updateStepSchema.safeParse({ step_id: 's1', status: 'finished' }).success).toBe(false);
  });

  it('needs something to change and unique ids in an edit', () => {
    expect(planEditSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(planEditSchema.safeParse({ version: 1, purpose: 'p' }).success).toBe(true);
    expect(
      planEditSchema.safeParse({ version: 1, steps: [{ id: 's1', title: 'a' }, { id: 's1', title: 'b' }] }).success,
    ).toBe(false);
    expect(revisePlanSchema.safeParse({ steps: [{ id: 's1', title: 'a' }, { id: 's1', title: 'b' }] }).success).toBe(false);
    expect(revisePlanSchema.safeParse({ steps: [] }).success).toBe(false);
  });
});

describe('stripLinks', () => {
  it("drops links to a run's unsaved reply and charts, keeping the rest", () => {
    const before: PlanStep[] = [
      { id: 's1', title: 'a', status: 'done', artifactIds: ['old', 'run-a1'], messageId: 'old-reply' },
      { id: 's2', title: 'b', status: 'done', artifactIds: ['run-a2'], messageId: 'run-reply' },
      { id: 's3', title: 'c', status: 'pending' },
    ];
    expect(stripLinks(before, 'run-reply', ['run-a1', 'run-a2'])).toEqual([
      { id: 's1', title: 'a', status: 'done', artifactIds: ['old'], messageId: 'old-reply' },
      { id: 's2', title: 'b', status: 'done' },
      { id: 's3', title: 'c', status: 'pending' },
    ]);
  });

  it('is null when no step links to the run', () => {
    expect(stripLinks(steps(), 'run-reply', ['run-a1'])).toBeNull();
  });
});

describe('stripMissingLinks', () => {
  const before: PlanStep[] = [
    { id: 's1', title: 'a', status: 'done', artifactIds: ['old', 'run-a1'], messageId: 'old-reply' },
    { id: 's2', title: 'b', status: 'done', artifactIds: ['run-a2'], messageId: 'run-reply' },
    { id: 's3', title: 'c', status: 'pending' },
  ];

  it('keeps only the links whose reply or artifact was saved', () => {
    expect(stripMissingLinks(before, { messageIds: new Set(['old-reply']), artifactIds: new Set(['old']) })).toEqual([
      { id: 's1', title: 'a', status: 'done', artifactIds: ['old'], messageId: 'old-reply' },
      { id: 's2', title: 'b', status: 'done' },
      { id: 's3', title: 'c', status: 'pending' },
    ]);
  });

  it('is null when every link was saved', () => {
    const saved = { messageIds: new Set(['old-reply', 'run-reply']), artifactIds: new Set(['old', 'run-a1', 'run-a2']) };
    expect(stripMissingLinks(before, saved)).toBeNull();
  });
});
