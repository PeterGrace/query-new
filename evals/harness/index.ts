import { getEvalConnection } from './snowflake';
import { collectCase, collectMode } from './collect';
import { recordCaseResult } from './collector';
import { runAgentCaseWithRetry } from './driver';
import { dumpTrace } from './trace-dump';
import { gradeAndSaveTrajectory } from './grade-and-save';
import { caseForRun, type CaseTest } from './overrides';
import type { CaseResult, EvalCase } from './types';

export type { EvalCase, CaseResult } from './types';

/**
 * Run one eval case end-to-end: drive the real agent loop (retrying a run that
 * dies on a transport error — see retry.ts), grade the trace, record the result
 * for the suite report, save its trajectory, and return it so the calling vitest
 * test can assert on it. This is the single entry point cases use.
 * The case runs with its UI override, or is skipped when it is off in the UI
 * (overrides.ts): `test` is the calling test's context. In collect mode it
 * only records the case for the catalog (collect.ts), as the repo has it.
 */
export async function runAndGrade(repoCase: EvalCase, test: CaseTest): Promise<CaseResult> {
  if (collectMode()) return collectCase(repoCase);
  const evalCase = await caseForRun(repoCase, test);
  const { transcript, ...trace } = await runAgentCaseWithRetry(evalCase);
  const conn = await getEvalConnection();
  dumpTrace(evalCase.id, trace);
  const result = await gradeAndSaveTrajectory(evalCase.id, evalCase, trace, transcript, conn);
  recordCaseResult(result);
  return result;
}

