// ============================================================
// Time-saved rubric — the POLICY layer
// ============================================================
// The judge (time-saved-judge.ts) only *observes* what happened in a
// conversation and classifies it. This file converts that classification into
// an "analyst hours saved" number via a transparent, tunable rate card.
//
// Keeping judgment (what happened) separate from policy (what it's worth) means
// every headline number on /usage is auditable back to (a) a specific
// conversation and (b) the published constants below. To re-price the metric,
// edit the constants and bump RUBRIC_VERSION — historical rows keep the version
// they were scored under, so you can tell pre/post-repricing rows apart.

export type AnswerQuality = 'none' | 'partial' | 'good' | 'excellent';
export type ComplexityTier = 'trivial' | 'standard' | 'involved' | 'complex';

/**
 * Bump when the constants below (or the judge prompt) change in a way that makes
 * new scores non-comparable to old ones. Stored per-row on time_saved_estimates.
 *
 * v2: scaled all BASE_HOURS anchors down 20% after calibration — the v1 numbers
 * ran ~20% high against reality. Re-priced existing rows in place from their
 * stored judgments (scripts/reprice-time-saved.ts) — no re-judging needed.
 */
export const RUBRIC_VERSION = 'v2';

/**
 * Analyst wall-clock hours to produce the equivalent answer by hand — writing
 * and validating the SQL, building the chart, and communicating the result.
 * Deliberately conservative anchors; calibrate against the backfill before
 * leadership relies on the totals. (v2 = v1 anchors × 0.8.)
 */
export const BASE_HOURS: Record<ComplexityTier, number> = {
  trivial: 0.2, // single simple lookup / one trivial query
  standard: 1.2, // a few queries, some joins/filters, maybe one chart
  involved: 3.2, // multi-source, iterative refinement, transformations, multiple charts
  complex: 6.4, // deep analysis, Python/stats/modeling, many iterations
};

/**
 * Scales the credit by how usable the delivered answer was. Capped at 1.0 — we
 * never pay a bonus for "excellent", we only discount for partial/none. This
 * keeps the metric defensible (it can only ever *under*-count a good outcome).
 */
export const QUALITY_MULTIPLIER: Record<AnswerQuality, number> = {
  none: 0,
  partial: 0.5,
  good: 1.0,
  excellent: 1.0,
};

export interface RubricJudgment {
  isAnalytical: boolean;
  answerQuality: AnswerQuality;
  complexityTier: ComplexityTier;
}

/**
 * The single source of truth for converting a judgment into hours. Pure and
 * deterministic — the same judgment always yields the same number. A
 * non-analytical conversation (chitchat, app-testing, broken session) is worth
 * zero regardless of complexity.
 */
export function computeHoursSaved(j: RubricJudgment): number {
  if (!j.isAnalytical) return 0;
  const base = BASE_HOURS[j.complexityTier] ?? 0;
  const mult = QUALITY_MULTIPLIER[j.answerQuality] ?? 0;
  // Round to 2dp so the numeric(5,2) column stores exactly what we compute.
  return Math.round(base * mult * 100) / 100;
}
