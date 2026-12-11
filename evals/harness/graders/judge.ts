import { JUDGE_MODEL } from '../../config';
import type { EvalCase, EvalTrace } from '../types';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { gradeWithJudge as judgeAnswer, type JudgeVerdict } from '@/lib/evals/judge';

export type { JudgeVerdict };

/** The shared answer judge (src/lib/evals/judge.ts) on the deployment org's provider with the env's JUDGE_MODEL. */
export function gradeWithJudge(evalCase: EvalCase, trace: EvalTrace, groundTruth: number | null): Promise<JudgeVerdict> {
  return judgeAnswer({ orgId: SINGLE_ORG_ID, model: JUDGE_MODEL }, evalCase, trace, groundTruth);
}
