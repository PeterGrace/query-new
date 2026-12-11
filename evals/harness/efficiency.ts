import { callCostUsd, normalizeModelId } from './pricing';
import type { CaseEfficiency, CaseResult, EfficiencyReport, EfficiencySummary, EvalTrace } from './types';

/**
 * Cost, call counts and latency for one run. Reported, never scored: efficiency
 * only means something next to the score, so the reports pair the two rather
 * than folding cost into `overall`.
 */
export function caseEfficiency(trace: EvalTrace): CaseEfficiency {
  const calls = trace.modelCalls ?? [];
  const costBySource: Record<string, number> = {};
  const unpriced = new Set<string>();
  let costUsd = 0;
  for (const call of calls) {
    const cost = callCostUsd(call);
    if (cost === null) {
      unpriced.add(normalizeModelId(call.model));
      continue;
    }
    costUsd += cost;
    costBySource[call.source] = (costBySource[call.source] ?? 0) + cost;
  }
  const sum = (key: 'input' | 'output' | 'cacheWrite' | 'cacheRead') => calls.reduce((a, c) => a + c[key], 0);
  return {
    costUsd,
    costBySource,
    ...(unpriced.size > 0 ? { unpricedModels: [...unpriced].sort() } : {}),
    inputTokens: sum('input'),
    outputTokens: sum('output'),
    cacheWriteTokens: sum('cacheWrite'),
    cacheReadTokens: sum('cacheRead'),
    modelCalls: calls.length,
    toolCalls: trace.toolCalls.length,
    durationMs: trace.durationMs,
  };
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

/** Nearest-rank percentile (p in 0..100) of an unsorted list; 0 when empty. */
export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/** Per-run mean of K repeats, so a K=3 case compares like-for-like with a K=1 baseline. */
export function meanEfficiency(runs: CaseEfficiency[]): CaseEfficiency | undefined {
  if (runs.length === 0) return undefined;
  const avg = (f: (e: CaseEfficiency) => number) => mean(runs.map(f));
  const sources = [...new Set(runs.flatMap((r) => Object.keys(r.costBySource)))];
  const unpriced = [...new Set(runs.flatMap((r) => r.unpricedModels ?? []))].sort();
  return {
    costUsd: avg((e) => e.costUsd),
    costBySource: Object.fromEntries(sources.map((s) => [s, avg((e) => e.costBySource[s] ?? 0)])),
    ...(unpriced.length > 0 ? { unpricedModels: unpriced } : {}),
    inputTokens: avg((e) => e.inputTokens),
    outputTokens: avg((e) => e.outputTokens),
    cacheWriteTokens: avg((e) => e.cacheWriteTokens),
    cacheReadTokens: avg((e) => e.cacheReadTokens),
    modelCalls: avg((e) => e.modelCalls),
    toolCalls: avg((e) => e.toolCalls),
    durationMs: avg((e) => e.durationMs),
  };
}

/** Roll a set of cases into one summary. Transport failures are left out: their cost and time say nothing. */
export function summarizeEfficiency(cases: CaseResult[]): EfficiencySummary {
  const measured = cases.filter((c) => c.efficiency && !c.infraFailure);
  const effs = measured.map((c) => c.efficiency!);
  const total = effs.reduce((a, e) => a + e.costUsd, 0);
  const passed = measured.filter((c) => c.passed).length;
  const prompt = effs.reduce((a, e) => a + e.inputTokens + e.cacheWriteTokens + e.cacheReadTokens, 0);
  const cacheRead = effs.reduce((a, e) => a + e.cacheReadTokens, 0);
  return {
    n: measured.length,
    totalCostUsd: total,
    medianCostUsd: percentile(
      effs.map((e) => e.costUsd),
      50,
    ),
    costPerPassUsd: passed > 0 ? total / passed : null,
    p50DurationMs: percentile(
      effs.map((e) => e.durationMs),
      50,
    ),
    p95DurationMs: percentile(
      effs.map((e) => e.durationMs),
      95,
    ),
    meanDurationMs: mean(effs.map((e) => e.durationMs)),
    meanModelCalls: mean(effs.map((e) => e.modelCalls)),
    meanToolCalls: mean(effs.map((e) => e.toolCalls)),
    cacheReadShare: prompt > 0 ? cacheRead / prompt : 0,
  };
}

export function buildEfficiencyReport(cases: CaseResult[]): EfficiencyReport {
  const modes = [...new Set(cases.map((c) => c.mode))].sort();
  return {
    ...summarizeEfficiency(cases),
    byMode: Object.fromEntries(modes.map((m) => [m, summarizeEfficiency(cases.filter((c) => c.mode === m))])),
  };
}

export interface EfficiencyRegression {
  caseId: string;
  metric: 'cost' | 'duration';
  baseline: number;
  current: number;
  /** current / baseline - 1. */
  change: number;
}

/**
 * Cases that got meaningfully more expensive or slower than the baseline. A case
 * needs both a relative rise (default 25%) and an absolute one (default $0.05 /
 * 15s) so cheap, fast cases don't flag on noise. Cases the baseline has no
 * efficiency for (baselines predating it) and transport failures are skipped.
 */
export function compareEfficiency(
  cases: CaseResult[],
  baseline: CaseResult[] | null | undefined,
  { pct = 0.25, minCostUsd = 0.05, minDurationMs = 15_000 } = {},
): EfficiencyRegression[] {
  if (!baseline) return [];
  const baseById = new Map(baseline.filter((c) => c.efficiency && !c.infraFailure).map((c) => [c.caseId, c.efficiency!]));
  const out: EfficiencyRegression[] = [];
  for (const c of cases) {
    const prev = baseById.get(c.caseId);
    if (!prev || !c.efficiency || c.infraFailure) continue;
    const checks: [EfficiencyRegression['metric'], number, number, number][] = [
      ['cost', prev.costUsd, c.efficiency.costUsd, minCostUsd],
      ['duration', prev.durationMs, c.efficiency.durationMs, minDurationMs],
    ];
    for (const [metric, before, now, minAbs] of checks) {
      if (before > 0 && now > before * (1 + pct) && now - before >= minAbs) {
        out.push({ caseId: c.caseId, metric, baseline: before, current: now, change: now / before - 1 });
      }
    }
  }
  return out;
}

/** "$1.23" with a cent floor for tiny amounts ("<$0.01"). */
export function formatUsd(n: number): string {
  if (n > 0 && n < 0.01) return '<$0.01';
  return `$${n.toFixed(2)}`;
}

/** One-line rollup, e.g. "$12.40 total · median $0.06/case · $0.07 per pass · p50 1m 4s / p95 3m 10s". */
export function formatEfficiencyLine(s: EfficiencySummary, formatDuration: (ms: number) => string): string {
  const perPass = s.costPerPassUsd === null ? 'no passes' : `${formatUsd(s.costPerPassUsd)} per pass`;
  return (
    `${formatUsd(s.totalCostUsd)} total · median ${formatUsd(s.medianCostUsd)}/case · ${perPass} · ` +
    `p50 ${formatDuration(s.p50DurationMs)} / p95 ${formatDuration(s.p95DurationMs)}` +
    (s.meanDurationMs !== undefined ? ` / mean ${formatDuration(s.meanDurationMs)}` : '') +
    ' · ' +
    `${s.meanModelCalls.toFixed(1)} model / ${s.meanToolCalls.toFixed(1)} tool calls per case · ` +
    `${(100 * s.cacheReadShare).toFixed(0)}% prompt cached`
  );
}
