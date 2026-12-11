import path from 'node:path';
import { beforeEach, describe, expect, it, test, vi } from 'vitest';
import { evalCaseHash } from '@/lib/evals/catalog';
import type { EvalOverrideForRun } from '@/lib/evals/override-store';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { recordOverrideNote } from './collector';
import { expandModes, mirrorToDashboard } from './modes';
import { caseForRun, decideOverride, loadRunOverrides, OFF_IN_THE_UI, type RunOverrides } from './overrides';
import type { EvalCase } from './types';

vi.mock('./collector', () => ({ recordOverrideNote: vi.fn() }));
// The case's test context, as its test fn passes it: a skip that throws like vitest's.
const skip = vi.fn((note?: string): never => {
  throw new Error(`skipped: ${note}`);
});
const ctx = { skip };

const chat: EvalCase = {
  id: 'c1',
  mode: 'analytics',
  prompt: 'What is ARR?',
  expectTools: { mustCall: ['get_metrics_docs'] },
  judgeRubric: 'Report ARR.',
  passThreshold: 0.8,
};
const hash = evalCaseHash(chat);
const override = (o: Partial<EvalOverrideForRun> = {}): EvalOverrideForRun => ({
  caseId: 'c1',
  baseHash: hash,
  disabled: false,
  patch: { judgeRubric: 'Report ARR in USD.', expectedFacts: ['USD'] },
  ...o,
});
const loaded = (...rows: EvalOverrideForRun[]) => async (): Promise<RunOverrides> => ({ byCase: new Map(rows.map((r) => [r.caseId, r])), files: new Map() });

describe('decideOverride', () => {
  it('no override: nothing to do', () => {
    expect(decideOverride(chat, undefined)).toEqual({ state: 'none' });
  });

  it('hash current and enabled: applied, with the validated patch', () => {
    expect(decideOverride(chat, override())).toEqual({ state: 'applied', patch: { judgeRubric: 'Report ARR in USD.', expectedFacts: ['USD'] } });
  });

  it('the repo changed the case: stale, disabled or not', () => {
    expect(decideOverride(chat, override({ baseHash: 'deadbeefdeadbeef' }))).toEqual({ state: 'stale' });
    expect(decideOverride(chat, override({ baseHash: 'deadbeefdeadbeef', disabled: true }))).toEqual({ state: 'stale' });
    expect(decideOverride({ ...chat, prompt: 'What is our ARR?' }, override())).toEqual({ state: 'stale' });
  });

  it('disabled, hash current: off, whatever the patch', () => {
    expect(decideOverride(chat, override({ disabled: true }))).toEqual({ state: 'off' });
    expect(decideOverride(chat, override({ disabled: true, patch: null, patchError: 'judgeRubric: too long' }))).toEqual({ state: 'off' });
  });

  it("a stored patch today's rules refuse: invalid, with why", () => {
    expect(decideOverride(chat, override({ patch: null, patchError: 'judgeRubric: too long' }))).toEqual({ state: 'invalid', error: 'judgeRubric: too long' });
  });

  it("a patch of a field the repo writes as code: invalid, and the code stays", () => {
    const withCode: EvalCase = {
      ...chat,
      expectKpis: [{ name: 'ARR', column: /arr/i, referenceSql: { sql: 'select 1', extract: (rows) => Number(rows[0].x) } }],
    };
    const patch = { expectKpis: [{ name: 'ARR', column: 'arr', value: 1, tolerance: 0.01 }] };
    expect(decideOverride(withCode, override({ baseHash: evalCaseHash(withCode), patch }), 'packs/x/evals/cases/a.eval.ts')).toEqual({
      state: 'invalid',
      error: 'expectKpis is written as code in packs/x/evals/cases/a.eval.ts; edit it in the repo.',
    });
  });

  it('a patch the repo already has: in the repo, nothing to do', () => {
    expect(decideOverride(chat, override({ patch: { judgeRubric: 'Report ARR.' } }))).toEqual({ state: 'in_repo' });
  });

  it('the repo adopted the values (so its hash changed): in the repo, not stale, as override-state.ts says', () => {
    const adopted: EvalCase = { ...chat, judgeRubric: 'Report ARR in USD.', expectedFacts: ['USD'] };
    expect(decideOverride(adopted, override())).toEqual({ state: 'in_repo' });
    // Disabled: in_repo doesn't apply, the hash decides.
    expect(decideOverride(adopted, override({ disabled: true }))).toEqual({ state: 'stale' });
  });
});

describe('loadRunOverrides', () => {
  const acme = { dir: path.join(process.cwd(), 'packs/acme/evals') };

  it("reads the deployment org's overrides of the pack the catalog names", async () => {
    const read = vi.fn(async () => [override()]);
    const o = await loadRunOverrides({ pack: async () => acme, read });
    expect(read).toHaveBeenCalledExactlyOnceWith(SINGLE_ORG_ID, 'acme');
    expect(o.byCase.get('c1')).toEqual(override());
    expect(o.files.get('acme-current-mrr')).toBe('packs/acme/evals/cases/analytics.eval.ts');
    expect(o.warning).toBeUndefined();
  });

  it('no pack, or a pack without a catalog: none, and no database read', async () => {
    const read = vi.fn(async () => [override()]);
    expect((await loadRunOverrides({ pack: async () => undefined, read })).byCase.size).toBe(0);
    expect((await loadRunOverrides({ pack: async () => ({ dir: path.join(process.cwd(), 'evals/harness/no-pack/evals') }), read })).byCase.size).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });

  it('a database that cannot be read: none, with a warning', async () => {
    const o = await loadRunOverrides({ pack: async () => acme, read: async () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:5432')) });
    expect(o.byCase.size).toBe(0);
    expect(o.warning).toBe('UI overrides could not be read, the repo cases ran: connect ECONNREFUSED 127.0.0.1:5432');
  });
});

describe('caseForRun', () => {
  beforeEach(() => {
    vi.mocked(recordOverrideNote).mockReset();
    skip.mockClear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('runs the case as it is, noting nothing, without an override', async () => {
    await expect(caseForRun(chat, ctx, loaded())).resolves.toBe(chat);
    expect(recordOverrideNote).not.toHaveBeenCalled();
  });

  it('runs the case with the patch applied, and notes it', async () => {
    const run = await caseForRun(chat, ctx, loaded(override()));
    expect(run).toEqual({ ...chat, judgeRubric: 'Report ARR in USD.', expectedFacts: ['USD'] });
    expect(recordOverrideNote).toHaveBeenCalledExactlyOnceWith({ caseId: 'c1', state: 'applied' });
  });

  it("a mirror inherits its chat case's override, under its own variant", async () => {
    const [, mirror] = expandModes([{ case: chat }], { c1: { rubricNote: 'As a widget.', passThreshold: 0.6 } }, ['analytics', 'dashboard']);
    const run = await caseForRun(mirror.case, ctx, loaded(override()));
    expect(run).toEqual(mirrorToDashboard({ ...chat, judgeRubric: 'Report ARR in USD.', expectedFacts: ['USD'] }, { rubricNote: 'As a widget.', passThreshold: 0.6 }));
    expect(run.judgeRubric).toBe('Report ARR in USD.\n\nAs a widget.');
    expect(recordOverrideNote).toHaveBeenCalledExactlyOnceWith({ caseId: 'c1@dashboard', state: 'applied' });
  });

  it('a stale override runs the repo version, and notes it', async () => {
    await expect(caseForRun(chat, ctx, loaded(override({ baseHash: 'deadbeefdeadbeef' })))).resolves.toBe(chat);
    expect(recordOverrideNote).toHaveBeenCalledExactlyOnceWith({ caseId: 'c1', state: 'stale' });
  });

  it("a mirror's staleness is its chat case's", async () => {
    const [mirror] = expandModes([{ case: chat }], {}, ['dashboard']);
    await expect(caseForRun(mirror.case, ctx, loaded(override({ baseHash: 'deadbeefdeadbeef' })))).resolves.toBe(mirror.case);
    expect(recordOverrideNote).toHaveBeenCalledExactlyOnceWith({ caseId: 'c1@dashboard', state: 'stale' });
  });

  it('an invalid stored patch runs the repo version, and notes why', async () => {
    await expect(caseForRun(chat, ctx, loaded(override({ patch: null, patchError: 'prompt: too long' })))).resolves.toBe(chat);
    expect(recordOverrideNote).toHaveBeenCalledExactlyOnceWith({ caseId: 'c1', state: 'invalid', error: 'prompt: too long' });
  });

  it('a case off in the UI skips the test, mirror too, and notes it', async () => {
    const off = loaded(override({ disabled: true }));
    await expect(caseForRun(chat, ctx, off)).rejects.toThrow(`skipped: ${OFF_IN_THE_UI}`);
    const [mirror] = expandModes([{ case: chat }], {}, ['dashboard']);
    await expect(caseForRun(mirror.case, ctx, off)).rejects.toThrow(`skipped: ${OFF_IN_THE_UI}`);
    expect(skip).toHaveBeenCalledTimes(2);
    expect(vi.mocked(recordOverrideNote).mock.calls).toEqual([[{ caseId: 'c1', state: 'off' }], [{ caseId: 'c1@dashboard', state: 'off' }]]);
  });

  it('an override the repo adopted runs the repo version, noted as nothing (not stale)', async () => {
    const adopted: EvalCase = { ...chat, judgeRubric: 'Report ARR in USD.', expectedFacts: ['USD'] };
    await expect(caseForRun(adopted, ctx, loaded(override()))).resolves.toBe(adopted);
    expect(recordOverrideNote).not.toHaveBeenCalled();
  });

  it("a mirror id with no chat case from expandModes isn't matched to an override", async () => {
    const loose = { ...chat, id: 'c1@dashboard', mode: 'dashboard' as const };
    await expect(caseForRun(loose, ctx, loaded(override({ disabled: true })))).resolves.toBe(loose);
  });
});

// Under test.concurrent, every started test is the runner's current test before
// any body runs: the skip must be the disabled case's own, not getCurrentTest()'s.
describe('caseForRun under test.concurrent: only the disabled case skips', () => {
  const on: EvalCase = { ...chat, id: 'c2' };
  const runs = loaded(override({ disabled: true }), override({ caseId: 'c2', baseHash: evalCaseHash(on), patch: {} }));

  test.concurrent('the disabled case', async (context) => {
    await caseForRun(chat, context, runs);
    throw new Error('ran a case that is off in the UI');
  });
  // .fails: passes only if its own body ran and threw, so a skip turned onto it fails this suite.
  test.concurrent.fails('a failing sibling', async (context) => {
    await caseForRun(on, context, runs);
    throw new Error('this case failed');
  });

  it('skipped the disabled case, and the sibling failed', ({ task }) => {
    const state = (name: string) => {
      const t = task.suite!.tasks.find((s) => s.name === name)!;
      return { state: t.result?.state, note: (t.result as { note?: string } | undefined)?.note };
    };
    expect(state('the disabled case')).toEqual({ state: 'skip', note: OFF_IN_THE_UI });
    expect(state('a failing sibling').state).toBe('pass');
  });
});
