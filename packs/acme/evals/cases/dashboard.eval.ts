import { test, expect } from 'vitest';
import { runAndGrade } from '../../../../evals/harness';
import { ACME_DASHBOARD_CASES } from './acme-cases';

/**
 * Acme Freight dashboard cases (acme-cases.ts). Each runs against a freshly
 * seeded empty dashboard and is graded on the SQL its widgets store.
 */
for (const { case: c } of ACME_DASHBOARD_CASES) {
  test.concurrent(`[${c.mode}] ${c.id}`, async (ctx) => {
    const result = await runAndGrade(c, ctx);
    expect(result.status, result.error).toBe('completed');
    expect(result.passed, `overall ${result.overall}, threshold ${result.passThreshold}`).toBe(true);
  });
}
