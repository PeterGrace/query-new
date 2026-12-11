import { test, expect } from 'vitest';
import { runAndGrade } from '../../../../evals/harness';
import { expandModes } from '../../../../evals/harness/modes';
import { ACME_CHAT_CASES, ACME_DASHBOARD_VARIANTS } from './acme-cases';

/**
 * Acme Freight chat cases: routing, time windows, the semantic layer and
 * scoping (acme-cases.ts). EVAL_MODES=analytics,dashboard also sends each to
 * the dashboard builder. test.concurrent, bounded by EVAL_CONCURRENCY, so the
 * cases in this one file don't run one at a time (see vitest.eval.config.ts).
 */
for (const { case: c, modeSkip } of expandModes(ACME_CHAT_CASES, ACME_DASHBOARD_VARIANTS)) {
  const runner = modeSkip ? test.skip : test.concurrent;
  runner(`[${c.mode}] ${c.id}${modeSkip ? ` (skipped — ${modeSkip})` : ''}`, async (ctx) => {
    const result = await runAndGrade(c, ctx);
    expect(result.status, result.error).toBe('completed');
    expect(result.passed, `overall ${result.overall}, threshold ${result.passThreshold}`).toBe(true);
  });
}
