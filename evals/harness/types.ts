import type snowflake from 'snowflake-sdk';
import type { RunTranscript } from '@/lib/agent/zidane/run-transcript';
import type { EvalMode, EvalTrace, GradableCase, GradeResult, KpiExpectation as SharedKpiExpectation } from '@/lib/evals/types';

// The trace and expectation types are shared with the app's graders (src/lib/evals).
export type {
  EvalMode,
  EvalTrace,
  GradeResult,
  ModelCallUsage,
  ReferenceSql,
  ToolCall,
  ToolExpectations,
  WidgetExpectations,
  WidgetWrite,
} from '@/lib/evals/types';

/**
 * What the driver returns: the trace plus the run's full conversation, for the
 * case's trajectory (trajectory.ts). Callers split the transcript off before
 * grading, so graders see exactly the trace they always did.
 */
export type RunTrace = EvalTrace & { transcript?: RunTranscript };

/** Builder mode: the workflow definition a run saved (create_workflow + merged update_workflow calls). */
export interface WorkflowWrite {
  name?: string;
  description?: string;
  systemPrompt?: string;
  allowedTools?: string[];
  /** How many update_workflow calls were merged into it. */
  updates: number;
}

/** Builder mode: what the saved workflow must look like, checked against the tool arguments. */
export interface WorkflowExpectations {
  nameMatches?: RegExp;
  /** Tool names that must each be in allowed_tools. */
  toolsMustInclude?: string[];
  /** Tool names that must not be in allowed_tools. */
  toolsMustNotInclude?: string[];
  systemPromptMinWords?: number;
  /** Each pattern must match the system prompt. */
  systemPromptMustMatch?: RegExp[];
}

/** A TypeScript pack's KPI: its column is always a RegExp (the string forms are for cases written as data). */
export type KpiExpectation = SharedKpiExpectation & { column: RegExp };

export type RoutingLayer = 'marts' | 'intermediate' | 'staging';
export type RoutingDifficulty = 'easy' | 'medium' | 'hard';

/**
 * Table-routing expectation for a case from the table-routing benchmark. The
 * prompts deliberately never name a table; we grade whether the agent ROUTED to
 * the correct dbt model / Snowflake table, not whether the numbers are right.
 *
 * `expectedTables[0]` is the primary (best) target; the rest are acceptable
 * backing/secondary tables. `referenceSql` is a reference answer only — never
 * executed and never the sole-correct query.
 */
export interface TableRoutingExpectation {
  expectedTables: string[];
  layer: RoutingLayer;
  domain: string;
  difficulty: RoutingDifficulty;
  rationale: string;
  referenceSql: string;
}

export interface EvalCase extends GradableCase {
  history?: { role: 'user' | 'assistant'; content: string }[];
  /** The "Visual story" setting the run is sent with; undefined = on, the users' default. */
  storyBlocks?: boolean;
  expectKpis?: KpiExpectation[];

  // (2c) builder mode: "is the saved workflow configured right?"
  expectWorkflow?: WorkflowExpectations;

  // (3) "did it route to the right data source?" — table-routing benchmark.
  // When present, the table_routing grader runs and data_quality is skipped.
  routing?: TableRoutingExpectation;
}

export interface CaseResult {
  caseId: string;
  mode: EvalMode;
  weight: number;
  passThreshold: number;
  status: EvalTrace['status'];
  error?: string;
  /**
   * The run died on a transport error (529 / dropped stream), so `overall` is a
   * forced 0 that says nothing about the agent. Reported separately from real
   * failures and never counted as a baseline regression.
   */
  infraFailure?: boolean;
  /** Runs driven for this case, including retried transport failures (default 1). */
  attempts?: number;
  /** Weighted mean of the graded dimensions, 0..1. */
  overall: number;
  passed: boolean;
  /** KPIs left ungraded (their reference SQL names a connection the harness can't reach, or failed: `errored`): the case is partial, never passed. */
  kpisSkipped?: { name: string; reason: string; errored?: true }[];
  /** Every KPI's reference query failed: the case is errored, not partial. */
  allKpisErrored?: true;
  grades: GradeResult[];
  toolCalls: string[];
  durationMs: number;
  /** Tokens burned by the agent-under-test (from `runs.{input,output}Tokens`). */
  tokens: { input: number; output: number };
  /** Tokens burned by the eval harness's own LLM judges (data-quality + routing) — grading overhead, not agent cost. */
  judgeTokens: { input: number; output: number };
  /** Present for table-routing cases — feeds the routing scoring matrix. */
  routing?: RoutingCaseInfo;
  /** Present when the case was run K>1 times — feeds the consistency report. */
  consistency?: ConsistencyInfo;
  /** Agent cost, call counts and latency — reported, never scored. Mean per run when K>1. */
  efficiency?: CaseEfficiency;
}

/** What one run of the agent cost to produce, independent of whether it was right. */
export interface CaseEfficiency {
  /** USD at Anthropic API list prices (see pricing.ts); excludes judge calls. */
  costUsd: number;
  costBySource: Record<string, number>;
  /** Models seen in claude_calls with no price-table entry; their calls are left out of costUsd. */
  unpricedModels?: string[];
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  /** Anthropic API calls, all sources. */
  modelCalls: number;
  toolCalls: number;
  durationMs: number;
}

/** Per-case routing detail recorded for the scoring matrix. */
export interface RoutingCaseInfo {
  layer: RoutingLayer;
  domain: string;
  difficulty: RoutingDifficulty;
  expectedTables: string[];
  /** Models/tables the extractor pulled from the trace (normalized leaves). */
  referencedModels: string[];
  /** The primary expected table was reached. */
  primaryHit: boolean;
  /**
   * How it was reached: `queried` (SQL/cube — the authoritative route),
   * `wrong-path` (only described, or only read as a dbt file), or `none`.
   * Needed because `referencedModels[0]` shows the expected table for both of
   * the first two.
   */
  primaryAccess?: 'queried' | 'wrong-path' | 'none';
  /** An acceptable secondary expected table was reached (but not the primary). */
  secondaryHit: boolean;
  judgeUsed: boolean;
  judgeVerdict?: 'correct' | 'partial' | 'incorrect';
}

/** Consistency metrics across K repeats of the same case. */
export interface ConsistencyInfo {
  k: number;
  /** Fraction of runs that hit the primary table — the headline reliability metric. */
  primaryHitRate: number;
  /** At least one run hit the primary. */
  passAtK: boolean;
  /** Every run hit the primary. */
  passAllK: boolean;
  /** The most-frequently-routed-to model across runs, or null. */
  modalModel: string | null;
  /** count(modalModel) / k — does it pick the SAME table every time? */
  modalStability: number;
  /** Population standard deviation of the per-run overall scores. */
  scoreStdDev: number;
  /** Every repeat's grades, so a dip in the mean can be traced to the run (and check) that caused it. */
  perRun?: RepeatRunSummary[];
}

/** One repeat of a case, reduced to what explains its score. */
export interface RepeatRunSummary {
  overall: number;
  status: CaseResult['status'];
  /** Score per graded dimension (table_routing, answer_accuracy, ...). */
  dimensions: Record<string, number>;
  /** Every failed check as "name: detail", across dimensions. */
  failedChecks: string[];
  toolCalls: string[];
}

/** Total token spend across a suite run, split by who burned it. */
export interface TokenSummary {
  agent: { input: number; output: number };
  judge: { input: number; output: number };
  total: { input: number; output: number };
}

/** What a case's UI override did in the run (overrides.ts), or why none could be read: one collector line. */
export type OverrideNote =
  | { caseId: string; state: 'applied' | 'stale' | 'off' }
  | { caseId: string; state: 'invalid'; error: string }
  | { warning: string };

/** The run's UI overrides by what they did, each list only when non-empty (report.ts summarizeOverrides). */
export interface OverrideSummary {
  /** Ran with the override applied. */
  applied?: string[];
  /** The repo changed the case since the override was saved: the repo version ran. */
  stale?: string[];
  /** Turned off on the Evals page: skipped. */
  off?: string[];
  /** The stored patch doesn't fit the case: the repo version ran. */
  invalid?: { caseId: string; error: string }[];
  /** The overrides couldn't be read: every case ran as the repo has it. */
  warnings?: string[];
}

export interface SuiteResult {
  timestamp: string;
  model: string;
  cases: CaseResult[];
  /** Weighted mean of all case overalls. */
  aggregate: number;
  tokens: TokenSummary;
  /** Cost / latency rollup, overall and per mode. Absent in baselines written before it existed. */
  efficiency?: EfficiencyReport;
  /** Wall-clock time to run the full suite (setup through teardown), in ms. */
  durationMs: number;
  /** What UI overrides did in the run; absent when none applied, was stale or off. */
  overrides?: OverrideSummary;
}

export interface EfficiencySummary {
  /** Cases with efficiency data (transport failures excluded). */
  n: number;
  totalCostUsd: number;
  medianCostUsd: number;
  /** Total cost divided by cases that passed — what a correct answer costs. Null when none passed. */
  costPerPassUsd: number | null;
  p50DurationMs: number;
  p95DurationMs: number;
  /** Mean case duration. Optional: results written before it existed don't carry it. */
  meanDurationMs?: number;
  meanModelCalls: number;
  meanToolCalls: number;
  /** cacheRead / (input + cacheWrite + cacheRead): how much of the prompt was served from cache. */
  cacheReadShare: number;
}

export interface EfficiencyReport extends EfficiencySummary {
  byMode: Record<string, EfficiencySummary>;
}

export interface RunHandle {
  conn: snowflake.Connection | null;
  profileId: string;
}
