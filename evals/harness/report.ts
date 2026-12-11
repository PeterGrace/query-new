import fs from 'node:fs';
import path from 'node:path';
import { AGENT_MODEL } from '../config';
import { INFRA_RETRIES } from './retry';
import { buildEfficiencyReport, compareEfficiency, formatEfficiencyLine, formatUsd } from './efficiency';
import { DASHBOARD_ID_SUFFIX, evalModes } from './modes';
import type { CaseResult, OverrideNote, OverrideSummary, SuiteResult, TokenSummary } from './types';

/** Each run's output (results, trajectories): not committed. The baselines are in each pack (pack.ts). */
export const RESULTS_DIR = path.join(process.cwd(), 'evals', 'results');

/** Sum agent + judge tokens across cases into a suite-level breakdown. */
export function summarizeTokens(cases: CaseResult[]): TokenSummary {
  const agent = {
    input: cases.reduce((a, c) => a + c.tokens.input, 0),
    output: cases.reduce((a, c) => a + c.tokens.output, 0),
  };
  const judge = {
    input: cases.reduce((a, c) => a + c.judgeTokens.input, 0),
    output: cases.reduce((a, c) => a + c.judgeTokens.output, 0),
  };
  return {
    agent,
    judge,
    total: { input: agent.input + judge.input, output: agent.output + judge.output },
  };
}

/** Compact human-readable token count, e.g. 812 -> "812", 214556 -> "214.6k", 1732000 -> "1.7M". */
export function formatTokenCount(n: number): string {
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`;
  return `${sign}${abs}`;
}

/**
 * What the run's UI overrides did, from the collector's notes (overrides.ts):
 * case ids by state, once each (a repeated case notes once per attempt), and
 * each list only when non-empty. Undefined when there is nothing to say.
 */
export function summarizeOverrides(notes: OverrideNote[]): OverrideSummary | undefined {
  const ids = (state: 'applied' | 'stale' | 'off') => [
    ...new Set(notes.flatMap((n) => ('state' in n && n.state === state ? [n.caseId] : []))),
  ];
  const invalid = [
    ...new Map(notes.flatMap((n) => ('state' in n && n.state === 'invalid' ? [[n.caseId, { caseId: n.caseId, error: n.error }] as const] : []))).values(),
  ];
  const warnings = [...new Set(notes.flatMap((n) => ('warning' in n ? [n.warning] : [])))];
  const summary: OverrideSummary = {};
  for (const state of ['applied', 'stale', 'off'] as const) {
    const list = ids(state);
    if (list.length > 0) summary[state] = list;
  }
  if (invalid.length > 0) summary.invalid = invalid;
  if (warnings.length > 0) summary.warnings = warnings;
  return Object.keys(summary).length > 0 ? summary : undefined;
}

/** One line per non-empty override list (the console summary; slack-report.ts formats its own). */
export function overrideLines(o: OverrideSummary | undefined): string[] {
  if (!o) return [];
  return [
    ...(o.applied ? [`Ran with UI overrides: ${o.applied.join(', ')}`] : []),
    ...(o.stale ? [`Stale overrides (repo version ran): ${o.stale.join(', ')}`] : []),
    ...(o.off ? [`Off in the UI: ${o.off.join(', ')}`] : []),
    ...(o.invalid ? [`Overrides not applied (repo version ran): ${o.invalid.map((i) => `${i.caseId} (${i.error})`).join(', ')}`] : []),
    ...(o.warnings ?? []),
  ];
}

/** Roll a set of case results into a suite aggregate (weighted mean of overalls). */
export function buildSuiteResult(
  cases: CaseResult[],
  timestamp: string,
  durationMs: number,
  overrides?: OverrideSummary,
): SuiteResult {
  const totalWeight = cases.reduce((a, c) => a + c.weight, 0);
  const aggregate =
    totalWeight > 0 ? cases.reduce((a, c) => a + c.overall * c.weight, 0) / totalWeight : 0;
  return {
    timestamp,
    model: AGENT_MODEL,
    cases,
    aggregate,
    tokens: summarizeTokens(cases),
    efficiency: buildEfficiencyReport(cases),
    durationMs,
    ...(overrides && { overrides }),
  };
}

/** Compact human-readable duration, e.g. 65_000 -> "1m 5s", 4_500 -> "4.5s". */
export function formatDuration(ms: number): string {
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const totalSeconds = Math.round(totalSec);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
}

/** Persist the suite to a timestamped JSON file and return its path. */
export function writeResults(suite: SuiteResult): string {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const safeStamp = suite.timestamp.replace(/[:.]/g, '-');
  const file = path.join(RESULTS_DIR, `${safeStamp}.json`);
  fs.writeFileSync(file, JSON.stringify(suite, null, 2));
  return file;
}

/** The pack's committed baseline (pack.ts baselinePath), or null when it has none. */
export function loadBaseline(file: string): SuiteResult | null {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as SuiteResult;
  } catch {
    return null;
  }
}

export interface Regression {
  caseId: string;
  baseline: number;
  current: number;
  delta: number;
}

/**
 * KPI checks within tolerance out of those graded (src/lib/evals/kpi.ts), for the given
 * cases, or null when none grades a KPI. Reported apart from the overall score:
 * it's the deterministic half of "are the numbers right".
 */
export function kpiTally(cases: CaseResult[]): { passed: number; total: number } | null {
  const checks = cases.flatMap((c) => c.grades.filter((g) => g.dimension === 'kpi').flatMap((g) => g.checks));
  return checks.length > 0 ? { passed: checks.filter((c) => c.passed).length, total: checks.length } : null;
}

/** Infra-failed cases: run died on a transport error, so `overall` is a forced 0. */
export function infraFailures(cases: CaseResult[]): CaseResult[] {
  return cases.filter((c) => c.infraFailure);
}

/**
 * Cases whose overall dropped meaningfully vs the committed baseline. Cases
 * whose run died on a transport error are skipped — see {@link infraFailures}.
 */
export function compareToBaseline(
  suite: SuiteResult,
  baseline: SuiteResult | null,
  epsilon = 0.05,
): Regression[] {
  if (!baseline) return [];
  const baseById = new Map(baseline.cases.map((c) => [c.caseId, c.overall]));
  const regressions: Regression[] = [];
  for (const c of suite.cases) {
    // A run killed by a 529 / dropped stream scores a forced 0 — that's a
    // transport outage, not a regression in the agent. Reported separately.
    if (c.infraFailure) continue;
    const prev = baseById.get(c.caseId);
    if (prev !== undefined && c.overall < prev - epsilon) {
      regressions.push({ caseId: c.caseId, baseline: prev, current: c.overall, delta: c.overall - prev });
    }
  }
  return regressions;
}

/**
 * Baseline cases with no result in this run: disabled, skipped by an env gate,
 * filtered out, or lost before they recorded one. compareToBaseline only sees
 * the cases that ran, so without this a run missing half the suite can still
 * read "no regressions".
 */
export function missingFromRun(cases: CaseResult[], baseline: SuiteResult | null): string[] {
  if (!baseline) return [];
  const ran = new Set(cases.map((c) => c.caseId));
  return baseline.cases.map((c) => c.caseId).filter((id) => !ran.has(id));
}

// Parsed like a pack's table-routing.loader.ts csvEnv / intEnv, so a value the loader ignores isn't a filter here either.
function csv(v: string | undefined): string[] | undefined {
  const parts = v?.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return parts?.length ? parts : undefined;
}

function positiveInt(v: string | undefined): boolean {
  const n = Number(v);
  return !!v && Number.isFinite(n) && n > 0;
}

/**
 * Why this run's configuration left a baseline case out, or null when the case
 * should have run. Mirrors what the suites select: expandModes (EVAL_MODES)
 * and, for table-routing cases, loadRoutingCases in the pack's
 * evals/cases/table-routing.loader.ts (ROUTING_MODES, then the
 * ROUTING_* filters, marts-only unless ROUTING_LAYERS or ROUTING_IDS is set).
 * ROUTING_LIMIT / ROUTING_SAMPLE pick from the whole fixture, so any routing
 * case left out under them counts as filtered.
 */
export function filteredBy(c: CaseResult, env: Record<string, string | undefined> = process.env): string | null {
  const isMirror = c.caseId.endsWith(DASHBOARD_ID_SUFFIX);
  // Only chat cases and their @dashboard mirrors depend on the modes; native dashboard/builder cases always run.
  if (isMirror || c.mode === 'analytics') {
    // The loader reads `ROUTING_MODES || EVAL_MODES`; every other suite reads EVAL_MODES.
    const modesVar = c.routing && env.ROUTING_MODES ? 'ROUTING_MODES' : 'EVAL_MODES';
    const mode = isMirror ? 'dashboard' : 'analytics';
    if (!evalModes(env[modesVar]).includes(mode)) return `${mode} mode off (${modesVar})`;
  }
  if (!c.routing) return null;
  const id = c.caseId.slice(0, isMirror ? -DASHBOARD_ID_SUFFIX.length : undefined).toLowerCase();
  const ids = csv(env.ROUTING_IDS);
  const layers = csv(env.ROUTING_LAYERS);
  if (ids && !ids.includes(id)) return 'ROUTING_IDS';
  if (layers ? !layers.includes(c.routing.layer.toLowerCase()) : !ids && c.routing.layer !== 'marts') {
    return layers ? 'ROUTING_LAYERS' : 'routing default: marts layer only';
  }
  const domains = csv(env.ROUTING_DOMAINS);
  if (domains && !domains.includes(c.routing.domain.toLowerCase())) return 'ROUTING_DOMAINS';
  const difficulties = csv(env.ROUTING_DIFFICULTY);
  if (difficulties && !difficulties.includes(c.routing.difficulty.toLowerCase())) return 'ROUTING_DIFFICULTY';
  for (const name of ['ROUTING_SAMPLE', 'ROUTING_LIMIT']) if (positiveInt(env[name])) return name;
  return null;
}

/** The CLI narrowing of a run: a `-t` pattern or file filters, or null for none. */
export function cliFilter(cli: { testNamePattern?: RegExp; files?: string[] }): string | null {
  const parts: string[] = [];
  if (cli.testNamePattern) parts.push(`-t ${cli.testNamePattern.source}`);
  if (cli.files?.length) parts.push(`files ${cli.files.join(' ')}`);
  return parts.length > 0 ? parts.join(', ') : null;
}

/** How a run covered the baseline. */
export interface Coverage {
  /** Baseline cases the run's configuration selected that recorded no result. */
  missing: string[];
  /** Baseline cases the configuration left out, counted per reason ({@link filteredBy}, {@link cliFilter}). */
  filtered: Record<string, number>;
  /** EVAL_ALLOW_MISSING=1: report the missing cases but don't fail the run. */
  allowMissing: boolean;
}

/**
 * Split the baseline cases with no result into those the run's configuration
 * left out (counted) and those it should have run (missing). A `-t` or file
 * filter can't be resolved to case ids here, so under one nothing is missing.
 * `offInUi`: cases skipped because they are off on the Evals page, left out too.
 */
export function coverageOf(
  cases: CaseResult[],
  baseline: SuiteResult | null,
  cli: { testNamePattern?: RegExp; files?: string[] } = {},
  env: Record<string, string | undefined> = process.env,
  offInUi: string[] = [],
): Coverage {
  const off = new Set(offInUi);
  const notRun = new Set(missingFromRun(cases, baseline));
  const cliReason = cliFilter(cli);
  const coverage: Coverage = { missing: [], filtered: {}, allowMissing: env.EVAL_ALLOW_MISSING === '1' };
  for (const c of baseline?.cases ?? []) {
    if (!notRun.has(c.caseId)) continue;
    const reason = filteredBy(c, env) ?? (off.has(c.caseId) ? 'off in the UI' : cliReason);
    if (reason) coverage.filtered[reason] = (coverage.filtered[reason] ?? 0) + 1;
    else coverage.missing.push(c.caseId);
  }
  return coverage;
}

/** A run that lost baseline cases it should have run fails, unless EVAL_ALLOW_MISSING=1 says that's expected. */
export function failsOnMissing(coverage: Coverage): boolean {
  return coverage.missing.length > 0 && !coverage.allowMissing;
}

/** Print a human-readable summary table + baseline diff to the console. */
export function printSummary(
  suite: SuiteResult,
  baseline: SuiteResult | null,
  coverage: Coverage = { missing: missingFromRun(suite.cases, baseline), filtered: {}, allowMissing: false },
): void {
  const baseById = baseline ? new Map(baseline.cases.map((c) => [c.caseId, c.overall])) : null;

  const rows = suite.cases.map((c) => {
    const prev = baseById?.get(c.caseId);
    const delta = prev !== undefined ? c.overall - prev : undefined;
    const kpi = kpiTally([c]);
    return {
      case: c.caseId,
      mode: c.mode,
      status: c.status,
      overall: c.overall.toFixed(2),
      pass: c.passed ? '✓' : c.allKpisErrored ? 'errored' : c.kpisSkipped ? 'partial' : '✗',
      'Δ baseline': delta === undefined ? '—' : (delta >= 0 ? '+' : '') + delta.toFixed(2),
      kpi: kpi ? `${kpi.passed}/${kpi.total}` : '—',
      tools: c.toolCalls.length,
      sec: Math.round(c.durationMs / 1000),
      cost: c.efficiency ? formatUsd(c.efficiency.costUsd) : '—',
      tokens: `${formatTokenCount(c.tokens.input)}/${formatTokenCount(c.tokens.output)}`,
      judge: `${formatTokenCount(c.judgeTokens.input)}/${formatTokenCount(c.judgeTokens.output)}`,
    };
  });

  // eslint-disable-next-line no-console
  console.log(
    `\n=== Eval suite (${suite.model}) — aggregate ${suite.aggregate.toFixed(3)} — ${formatDuration(suite.durationMs)} ===`,
  );
  // eslint-disable-next-line no-console
  console.table(rows);

  const t = suite.tokens;
  // eslint-disable-next-line no-console
  console.log(
    `\nTokens (in/out) — agent: ${formatTokenCount(t.agent.input)}/${formatTokenCount(t.agent.output)} · ` +
      `judge: ${formatTokenCount(t.judge.input)}/${formatTokenCount(t.judge.output)} · ` +
      `total: ${formatTokenCount(t.total.input)}/${formatTokenCount(t.total.output)}`,
  );
  if (baseline) {
    const bt = baseline.tokens;
    if (bt) {
      const dIn = t.total.input - bt.total.input;
      const dOut = t.total.output - bt.total.output;
      // eslint-disable-next-line no-console
      console.log(
        `Δ vs baseline — in: ${dIn >= 0 ? '+' : ''}${formatTokenCount(dIn)}, out: ${dOut >= 0 ? '+' : ''}${formatTokenCount(dOut)}`,
      );
    }
  }

  const kpis = kpiTally(suite.cases);
  if (kpis) {
    console.log(`KPIs — ${kpis.passed}/${kpis.total} within tolerance of the reference`);
  }

  printEfficiency(suite, baseline);

  const overrides = overrideLines(suite.overrides);
  if (overrides.length > 0) console.log(`\n${overrides.join('\n')}`);

  const infra = infraFailures(suite.cases);
  if (infra.length > 0) {
    // eslint-disable-next-line no-console
    console.warn(
      `\n⚠️  ${infra.length} case(s) scored 0 on a transport failure, not a bad answer ` +
        `(retried ${INFRA_RETRIES}x — raise EVAL_INFRA_RETRIES to retry harder):`,
    );
    for (const c of infra) {
      // eslint-disable-next-line no-console
      console.warn(`   ${c.caseId}: ${c.error ?? 'unknown error'} (${c.attempts ?? 1} attempt(s))`);
    }
  }

  const partial = suite.cases.filter((c) => c.kpisSkipped);
  if (partial.length > 0) {
    // eslint-disable-next-line no-console
    console.warn(`\n⚠️  ${partial.length} case(s) partial or errored, not passed: KPIs skipped or errored, the rest graded:`);
    for (const c of partial) {
      // eslint-disable-next-line no-console
      for (const k of c.kpisSkipped ?? []) console.warn(`   ${c.caseId}: KPI ${k.name}${k.errored ? ' errored' : ''} — ${k.reason}`);
    }
  }

  const regressions = compareToBaseline(suite, baseline);
  if (regressions.length > 0) {
    // eslint-disable-next-line no-console
    console.warn(`\n⚠️  ${regressions.length} regression(s) vs baseline:`);
    for (const r of regressions) {
      // eslint-disable-next-line no-console
      console.warn(`   ${r.caseId}: ${r.baseline.toFixed(2)} → ${r.current.toFixed(2)} (${r.delta.toFixed(2)})`);
    }
  } else if (baseline) {
    const partial = coverage.missing.length > 0 || Object.keys(coverage.filtered).length > 0;
    // eslint-disable-next-line no-console
    console.log(`\n✓ No regressions vs baseline${partial ? ' among the cases that ran' : ''}.`);
  } else {
    // eslint-disable-next-line no-console
    console.log('\n(no baseline.json yet — commit this run as baseline once it looks right)');
  }

  printMissing(coverage, baseline?.cases.length ?? 0);
}

export function printMissing({ missing, filtered, allowMissing }: Coverage, baselineCount: number): void {
  // Left out by design (modes, ROUTING_*, -t, files): count them, don't list them.
  const reasons = Object.entries(filtered);
  if (reasons.length > 0) {
    const total = reasons.reduce((a, [, n]) => a + n, 0);
    const why = reasons.map(([reason, n]) => `${n} ${reason}`).join(', ');
    console.log(`\n${total} of ${baselineCount} baseline case(s) filtered out by this run's configuration (${why}).`);
  }
  if (missing.length === 0) return;
  console.warn(
    `\n⚠️  ${missing.length} of ${baselineCount} baseline case(s) did not run, so the aggregate covers less than the baseline:`,
  );
  for (const id of missing) {
    console.warn(`   ${id}`);
  }
  console.warn(
    allowMissing
      ? '   EVAL_ALLOW_MISSING=1: reported, not failing the run.'
      : '   Failing the run. Run them (a skipped case prints what to set), or set EVAL_ALLOW_MISSING=1 ' +
          'if leaving them out is intended.',
  );
}


/**
 * Agent cost and latency, overall and per mode, plus cases that got >25% more
 * expensive or slower than the baseline. Reported, never a failure: one run's
 * cost is noisy, so treat a flag as "look at this", not a regression.
 */
function printEfficiency(suite: SuiteResult, baseline: SuiteResult | null): void {
  const e = suite.efficiency;
  if (!e || e.n === 0) return;
  console.log(`\nAgent cost (API list prices) — ${formatEfficiencyLine(e, formatDuration)}`);
  for (const [mode, m] of Object.entries(e.byMode)) {
    if (m.n > 0) console.log(`    ${mode}: ${formatEfficiencyLine(m, formatDuration)}`);
  }
  const unpriced = [...new Set(suite.cases.flatMap((c) => c.efficiency?.unpricedModels ?? []))];
  if (unpriced.length > 0) {
    console.warn(`    ⚠️  no price for ${unpriced.join(', ')} — those calls are left out of the cost (add them to pricing.ts)`);
  }
  if (baseline?.efficiency) {
    const b = baseline.efficiency;
    const dCost = e.totalCostUsd - b.totalCostUsd;
    console.log(
      `Δ vs baseline — cost ${dCost >= 0 ? '+' : '-'}${formatUsd(Math.abs(dCost))}, ` +
        `median/case ${formatUsd(b.medianCostUsd)} → ${formatUsd(e.medianCostUsd)}, ` +
        `p95 ${formatDuration(b.p95DurationMs)} → ${formatDuration(e.p95DurationMs)}`,
    );
  }
  const flagged = compareEfficiency(suite.cases, baseline?.cases);
  if (flagged.length > 0) {
    console.warn(`\n⚠️  ${flagged.length} case(s) cost or took >25% more than the baseline (reported, not scored):`);
    for (const f of flagged) {
      const fmt = f.metric === 'cost' ? formatUsd : formatDuration;
      console.warn(`   ${f.caseId} ${f.metric}: ${fmt(f.baseline)} → ${fmt(f.current)} (+${(100 * f.change).toFixed(0)}%)`);
    }
  }
}
