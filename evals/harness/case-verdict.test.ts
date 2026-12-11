import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { getCurrentSuite, getFn } from 'vitest/suite';
import { readRepoCatalog } from '@/lib/evals/catalog';
import type { EvalOverrideForRun } from '@/lib/evals/override-store';
import type { EvalCase, EvalTrace } from './types';

// The agent, the judge, the warehouse and the overrides' database are stubbed;
// the case file, runAndGrade, the override and the graders are real.
vi.mock('./driver', () => ({
  runAgentCaseWithRetry: vi.fn(async (c: EvalCase): Promise<EvalTrace> => ({
    runId: `run-${c.id}`,
    sessionId: `session-${c.id}`,
    status: 'completed',
    toolCalls: (c.expectTools?.mustCall ?? []).map((name) => ({ name, input: {} })),
    finalText: 'The tables are orders and customers.',
    artifacts: [],
    tokens: { input: 1, output: 1 },
    durationMs: 1,
  })),
}));
vi.mock('./graders/judge', () => ({ gradeWithJudge: vi.fn(async () => ({ score: 1, rationale: 'stub judge', usage: { input: 0, output: 0 } })) }));
vi.mock('./snowflake', () => ({ getEvalConnection: vi.fn(async () => null), runReferenceQuery: vi.fn() }));
vi.mock('./trace-dump', () => ({ dumpTrace: vi.fn() }));
vi.mock('./trajectory', () => ({ saveTrajectory: vi.fn() }));

const CASE = 'acme-no-needless-query';
const { rows } = vi.hoisted(() => ({ rows: [] as EvalOverrideForRun[] }));
vi.mock('@/lib/evals/override-store', () => ({ getEvalOverridesForRun: vi.fn(async () => rows) }));

/**
 * A case file's test fails on the graded verdict (combineGrades' `passed`), not
 * on overall vs passThreshold: with a UI override of passThreshold 0, a KPI
 * miss scores overall 0, which is >= 0, but the case failed.
 */
describe("a case file's test fails when the case's verdict is a fail", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'case-verdict-'));
  vi.stubEnv('EVAL_COLLECT', '');
  vi.stubEnv('EVAL_COLLECTOR_FILE', path.join(dir, 'run.jsonl'));
  vi.stubEnv('EVAL_PACK', 'acme');
  vi.stubEnv('EVAL_MODES', 'analytics');
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  const hash = readRepoCatalog('acme')!.cases.find((c) => c.id === CASE)!.hash;
  rows.push({
    caseId: CASE,
    baseHash: hash,
    disabled: false,
    // No query returns the figure (the trace has no artifacts): the KPI misses.
    patch: { passThreshold: 0, expectKpis: [{ name: 'Tables', column: 'table_count', value: 12, tolerance: 0 }] },
  });

  // Acme's chat cases, registered but not run by the runner: the test below calls one.
  let cases: ReturnType<typeof getCurrentSuite> | undefined;
  describe.skip('analytics.eval.ts', async () => {
    cases = getCurrentSuite();
    await import('../../packs/acme/evals/cases/analytics.eval');
  });

  it('a failed KPI under passThreshold 0 fails the test', async () => {
    const test = cases!.tasks.find((t) => t.name === `[analytics] ${CASE}`)!;
    await expect(getFn(test as Parameters<typeof getFn>[0])()).rejects.toThrow(/overall 0, threshold 0: expected false to be true/);
  });
});
