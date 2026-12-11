import type snowflake from 'snowflake-sdk';
import { DEFAULT_PASS_THRESHOLD, answerCheckEnabled } from '../config';
import type { CaseResult, EvalCase, EvalTrace, GradeResult } from './types';
import { gradeWithJudge } from './graders/judge';
import { extractReferencedModels } from './graders/routing-extract';
import { gradeRouting } from './graders/routing';
import { judgeRouting } from './graders/routing-judge';
import { confirmAnswerVerdict, executeReferenceSql, judgeAnswerAgainstReference } from './graders/answer-check';
import { extractWorkflowWrite, gradeWorkflow } from './graders/workflow';
import { runReferenceQuery } from './snowflake';
import { caseEfficiency } from './efficiency';
import { gradeTrace, type JudgeTokens } from '@/lib/evals/grade';
import { everyKpiErrored, NoReferenceWarehouseError } from '@/lib/evals/kpi';

/**
 * Grade a finished trace across the dimensions the case declares, and roll the
 * dimension scores into an overall pass/fail. The shared graders
 * (src/lib/evals/grade.ts) score tool usage, widgets, KPIs and data quality; the
 * harness adds workflow, routing and the routing answer check. Maps to the owner's concerns:
 *   - tool_usage    → "tool calls happen"
 *   - data_quality  → "data quality is there" (facts + reference-SQL + judge)
 *   - kpi           → the figures the run's own queries returned match the reference
 *   - widgets       → dashboard mode: the saved widget SQL uses the right source
 *   - workflow      → builder mode: the saved workflow's name, tools and prompt
 */
export async function gradeCase(
  evalCase: EvalCase,
  trace: EvalTrace,
  conn: snowflake.Connection | null,
): Promise<CaseResult> {
  const weight = evalCase.weight ?? 1;
  const passThreshold = evalCase.passThreshold ?? DEFAULT_PASS_THRESHOLD;
  const toolNames = trace.toolCalls.map((t) => t.name);
  let routingInfo: CaseResult['routing'];

  // A failed run scores zero — no point grading partial output. For routing
  // cases we still record what the agent referenced (it may have reached the
  // right table before crashing) so the report can tell failures from misses.
  if (trace.status === 'failed') {
    if (evalCase.routing) {
      const r = gradeRouting(evalCase.routing, extractReferencedModels(trace));
      routingInfo = {
        layer: evalCase.routing.layer,
        domain: evalCase.routing.domain,
        difficulty: evalCase.routing.difficulty,
        expectedTables: evalCase.routing.expectedTables,
        referencedModels: r.referencedModels,
        primaryHit: r.primaryHit,
        primaryAccess: r.primaryAccess,
        secondaryHit: r.secondaryHit,
        judgeUsed: false,
      };
    }
    return {
      caseId: evalCase.id,
      mode: evalCase.mode,
      weight,
      passThreshold,
      status: trace.status,
      error: trace.error,
      infraFailure: trace.infraFailure,
      attempts: trace.attempts,
      overall: 0,
      passed: false,
      grades: [],
      toolCalls: toolNames,
      durationMs: trace.durationMs,
      tokens: trace.tokens,
      judgeTokens: { input: 0, output: 0 },
      routing: routingInfo,
      efficiency: caseEfficiency(trace),
    };
  }

  // Graded between the shared widgets and KPI dimensions, as they always were.
  const harnessDimensions = async (judgeTokens: JudgeTokens): Promise<GradeResult[]> => {
    const grades: GradeResult[] = [];

    // Dimension — builder workflow: the definition the run actually saved.
    if (evalCase.expectWorkflow) {
      grades.push(gradeWorkflow(evalCase.expectWorkflow, extractWorkflowWrite(trace)));
    }

    // Dimension — table routing (the table-routing benchmark). Deterministic
    // extraction is authoritative; the LLM judge only adjudicates near-misses and
    // can only raise the score (max), never lower a clean deterministic hit.
    if (evalCase.routing) {
      const referenced = extractReferencedModels(trace);
      const r = gradeRouting(evalCase.routing, referenced);
      let dimScore = r.grade.score;
      let judgeUsed = false;
      let judgeVerdict: 'correct' | 'partial' | 'incorrect' | undefined;
      const checks: GradeResult['checks'] = [...r.grade.checks];

      if (r.needsJudge) {
        const verdict = await judgeRouting(evalCase.routing, referenced, evalCase.prompt).catch(() => null);
        if (verdict) {
          judgeUsed = true;
          judgeVerdict = verdict.verdict;
          dimScore = Math.max(dimScore, verdict.score);
          judgeTokens.input += verdict.usage.input;
          judgeTokens.output += verdict.usage.output;
          checks.push({
            name: 'routing judge',
            passed: verdict.score >= 0.6,
            detail: `${verdict.verdict} — ${verdict.rationale}`,
          });
        }
      }

      grades.push({ ...r.grade, checks, score: dimScore });
      routingInfo = {
        layer: evalCase.routing.layer,
        domain: evalCase.routing.domain,
        difficulty: evalCase.routing.difficulty,
        expectedTables: evalCase.routing.expectedTables,
        referencedModels: r.referencedModels,
        primaryHit: r.primaryHit,
        primaryAccess: r.primaryAccess,
        secondaryHit: r.secondaryHit,
        judgeUsed,
        judgeVerdict,
      };
    }

    // Dimension — answer accuracy (on by default; ROUTING_VERIFY_ANSWER=0 turns it off): execute the routing
    // case's reference SQL and check the agent's reported figures against its result.
    // Routing grades WHERE the agent looked; this grades what it concluded.
    if (evalCase.routing && answerCheckEnabled()) {
      const checks: GradeResult['checks'] = [];
      let score = 0;
      try {
        const reference = await executeReferenceSql(conn, evalCase.routing.referenceSql);
        if (!reference) {
          console.warn(`[eval] ${evalCase.id}: answer check on but no Snowflake connection — skipped`);
        } else {
          const v = await confirmAnswerVerdict(() => judgeAnswerAgainstReference(evalCase.prompt, trace, reference));
          judgeTokens.input += v.usage.input;
          judgeTokens.output += v.usage.output;
          score = v.score;
          checks.push({ name: 'reference SQL executed', passed: true, detail: `${reference.rows.length} row(s)` });
          checks.push({ name: 'answer matches reference', passed: v.score >= 1, detail: `${v.verdict}${v.votes.length > 1 ? ` (votes: ${v.votes.join('/')})` : ''} — ${v.rationale}` });
          grades.push({ dimension: 'answer_accuracy', score, checks });
        }
      } catch (err) {
        // A broken reference query is the fixture's fault, not the agent's: surface it, don't score it.
        console.warn(`[eval] ${evalCase.id}: answer check skipped — ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return grades;
  };

  // The harness has one warehouse; running a KPI's SQL on it when the KPI names another would grade against the wrong data.
  // Those KPIs are skipped alone, so the rest still grade, and the case reads partial rather than passed.
  const kpisSkipped = (evalCase.expectKpis ?? []).flatMap((k) => k.referenceSql?.connection === undefined ? [] : [{
    name: k.name,
    reason: `reference SQL names connection "${k.referenceSql.connection}", and the eval harness runs it on its one warehouse only`,
  }]);
  for (const k of kpisSkipped) console.warn(`[eval] ${evalCase.id}: KPI ${k.name} skipped — ${k.reason}`);
  const gradable = kpisSkipped.length === 0 ? evalCase : { ...evalCase, expectKpis: evalCase.expectKpis?.filter((k) => k.referenceSql?.connection === undefined) };

  const graded = await gradeTrace(gradable, trace, {
    runReferenceSql: conn
      ? async (sql, connection) => {
          if (connection !== undefined) throw new NoReferenceWarehouseError(`reference SQL names connection "${connection}", and the eval harness runs it on its one warehouse only`);
          return runReferenceQuery(conn, sql);
        }
      : null,
    judge: (_case, t, groundTruth) => gradeWithJudge(evalCase, t, groundTruth),
    extraDimensions: harnessDimensions,
    warn: (message) => console.warn(`[eval] ${evalCase.id}: ${message}`),
  });

  // gradeTrace's own ungraded KPIs (no warehouse, a failed reference query) make the case partial too, or errored when every KPI's query failed.
  const skipped = [...kpisSkipped, ...graded.kpisUngraded];
  const allKpisErrored = everyKpiErrored(evalCase.expectKpis ?? [], graded.kpisUngraded);
  return {
    caseId: evalCase.id,
    mode: evalCase.mode,
    weight: graded.weight,
    passThreshold: graded.passThreshold,
    status: trace.status,
    attempts: trace.attempts,
    overall: graded.overall,
    passed: graded.passed && skipped.length === 0,
    ...(skipped.length > 0 ? { kpisSkipped: skipped } : {}),
    ...(allKpisErrored ? { allKpisErrored: true as const } : {}),
    grades: graded.grades,
    toolCalls: toolNames,
    durationMs: trace.durationMs,
    tokens: trace.tokens,
    judgeTokens: graded.judgeTokens,
    routing: routingInfo,
    efficiency: caseEfficiency(trace),
  };
}
