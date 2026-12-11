import type snowflake from 'snowflake-sdk';
import type { RunTranscript } from '@/lib/agent/zidane/run-transcript';
import { gradeCase } from './grade';
import { saveTrajectory } from './trajectory';
import type { CaseResult, EvalCase, EvalTrace } from './types';

/**
 * Grade one run and save its trajectory as `<name>.json`. The run's rows are
 * deleted by then, so when grading throws (a judge call, say) the trajectory is
 * still saved, ungraded with the error, before the error goes on to fail the case.
 */
export async function gradeAndSaveTrajectory(
  name: string,
  evalCase: EvalCase,
  trace: EvalTrace,
  transcript: RunTranscript | undefined,
  conn: snowflake.Connection | null,
): Promise<CaseResult> {
  let result: CaseResult;
  try {
    result = await gradeCase(evalCase, trace, conn);
  } catch (err) {
    saveTrajectory(name, evalCase, trace, transcript, { gradeError: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  saveTrajectory(name, evalCase, trace, transcript, result);
  return result;
}
