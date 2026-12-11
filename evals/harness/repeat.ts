import { runAgentCaseWithRetry } from './driver';
import { gradeAndSaveTrajectory } from './grade-and-save';
import { kpiCheckFailed } from '@/lib/evals/kpi';
import { getEvalConnection } from './snowflake';
import { recordCaseResult } from './collector';
import { meanEfficiency } from './efficiency';
import { dumpTrace } from './trace-dump';
import { caseForRun, type CaseTest } from './overrides';
import type { CaseResult, ConsistencyInfo, EvalCase, RepeatRunSummary } from './types';

export interface RepeatedCaseResult {
  /** The aggregate result recorded to the collector (overall = mean of the K runs). */
  aggregate: CaseResult;
  /** Every individual graded run, for debugging. */
  runs: CaseResult[];
  consistency: ConsistencyInfo;
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function popStdDev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

/** Most frequent non-null value + its count. */
function mode(xs: (string | null)[]): { value: string | null; count: number } {
  const counts = new Map<string, number>();
  for (const x of xs) if (x) counts.set(x, (counts.get(x) ?? 0) + 1);
  let best: string | null = null;
  let bestCount = 0;
  for (const [v, c] of counts) {
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return { value: best, count: bestCount };
}

function summarizeRun(r: CaseResult): RepeatRunSummary {
  return {
    overall: r.overall,
    status: r.status,
    dimensions: Object.fromEntries(r.grades.map((g) => [g.dimension, g.score])),
    failedChecks: r.grades.flatMap((g) =>
      g.checks.filter((c) => !c.passed).map((c) => (c.detail ? `${c.name}: ${c.detail}` : c.name)),
    ),
    toolCalls: r.toolCalls,
  };
}

/**
 * Run a case K times to measure routing CONSISTENCY, not just accuracy. Each
 * iteration is a fresh seed/run/cleanup (the driver isolates per run); runs are
 * serial to respect the suite's single-fork policy and avoid hammering the API.
 * Each iteration also retries its own transport failures (see retry.ts), so a
 * 529 doesn't get recorded as an inconsistent route.
 *
 * Records ONE aggregate CaseResult to the collector (overall = mean of the K
 * runs) with the consistency metrics attached, so the existing report machinery
 * still works unchanged. The case's UI override applies as in runAndGrade.
 */
export async function runAndGradeRepeated(repoCase: EvalCase, k: number, test: CaseTest): Promise<RepeatedCaseResult> {
  const evalCase = await caseForRun(repoCase, test);
  const conn = await getEvalConnection();
  const runs: CaseResult[] = [];

  for (let i = 0; i < k; i++) {
    const name = `${evalCase.id}.run${i + 1}`;
    const { transcript, ...trace } = await runAgentCaseWithRetry(evalCase);
    dumpTrace(name, trace);
    runs.push(await gradeAndSaveTrajectory(name, evalCase, trace, transcript, conn));
  }

  // A completed run no check scored (e.g. its only KPI's reference query failed) has no verdict on the agent, so it's
  // left out of the mean and the spread, as a skip; a failed run still counts as 0. Rounded once, so the float sum's run
  // order can't move a mean that sits on the threshold to either side of it here, in db-results.ts or in the stored score.
  const unscored = (r: CaseResult) => r.status === 'completed' && r.grades.length === 0;
  const scored = runs.filter((r) => !unscored(r)).map((r) => r.overall);
  const meanOverall = Math.round(mean(scored) * 1e9) / 1e9;
  const primaryHits = runs.map((r) => (r.routing?.primaryHit ? 1 : 0));
  const primaryHitRate = mean(primaryHits);
  const routedModels = runs.map((r) => r.routing?.referencedModels?.[0] ?? null);
  const m = mode(routedModels);

  const consistency: ConsistencyInfo = {
    k,
    primaryHitRate,
    passAtK: primaryHits.some((h) => h === 1),
    passAllK: primaryHits.every((h) => h === 1),
    modalModel: m.value,
    modalStability: k > 0 ? m.count / k : 0,
    scoreStdDev: popStdDev(scored),
    perRun: runs.map(summarizeRun),
  };

  // Representative snapshot: the completed run whose overall is closest to the mean. A failed run has no grades, and
  // as the snapshot it would make the aggregate read ungraded (db-results.ts) rather than failed.
  const completed = runs.filter((r) => r.status === 'completed');
  const representative = (completed.length > 0 ? completed : runs).reduce((best, r) =>
    Math.abs(r.overall - meanOverall) < Math.abs(best.overall - meanOverall) ? r : best,
  );
  // Every run's skipped KPIs, once each by name: a skipped KPI in any run means the case wasn't fully graded.
  const kpisSkipped = [...new Map(runs.flatMap((r) => r.kpisSkipped ?? []).map((s) => [s.name, s])).values()];

  const aggregate: CaseResult = {
    ...representative,
    status: runs.some((r) => r.status === 'completed') ? 'completed' : 'failed',
    // Any transport-failed repeat drags the mean down for reasons that have
    // nothing to do with routing — flag the aggregate so the report can say so.
    infraFailure: runs.some((r) => r.infraFailure),
    attempts: runs.reduce((a, r) => a + (r.attempts ?? 1), 0),
    overall: meanOverall,
    // One run with a wrong KPI figure fails the aggregate: the mean could otherwise carry it. A skipped KPI or an unscored
    // run never passes, so this agrees with the stored not_graded (db-results.ts).
    passed: meanOverall >= representative.passThreshold && !runs.some((r) => kpiCheckFailed(r.grades)) && kpisSkipped.length === 0 && !runs.some(unscored),
    kpisSkipped: kpisSkipped.length > 0 ? kpisSkipped : undefined,
    // Errored only when every run's KPIs all errored; a run that graded one is judged as a repeat (db-results.ts).
    allKpisErrored: runs.every((r) => r.allKpisErrored) ? true : undefined,
    // Sum so the reported duration reflects total work across the K runs.
    durationMs: runs.reduce((a, r) => a + r.durationMs, 0),
    tokens: {
      input: runs.reduce((a, r) => a + r.tokens.input, 0),
      output: runs.reduce((a, r) => a + r.tokens.output, 0),
    },
    judgeTokens: {
      input: runs.reduce((a, r) => a + r.judgeTokens.input, 0),
      output: runs.reduce((a, r) => a + r.judgeTokens.output, 0),
    },
    consistency,
    // Per-run mean (not the sum used for tokens above), so a K=3 case compares like-for-like with a K=1 baseline.
    efficiency: meanEfficiency(runs.flatMap((r) => (r.efficiency ? [r.efficiency] : []))),
  };

  recordCaseResult(aggregate);
  return { aggregate, runs, consistency };
}
