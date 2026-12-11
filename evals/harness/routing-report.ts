import fs from 'node:fs';
import path from 'node:path';
import { AGENT_MODEL } from '../config';
import type { CaseResult, EfficiencyReport, TokenSummary } from './types';
import { formatDuration, formatTokenCount, infraFailures, summarizeTokens } from './report';
import { buildEfficiencyReport, formatEfficiencyLine, formatUsd } from './efficiency';
import { INFRA_RETRIES } from './retry';

const RESULTS_DIR = path.join(process.cwd(), 'evals', 'results');

export interface RoutingMatrixCell {
  n: number;
  /** Mean routing accuracy (0..1) across the cell's cases. */
  meanAccuracy: number;
  /** Mean primary-hit rate — how reliably it found the right table. */
  primaryHitRate: number;
}

export interface RoutingReport {
  timestamp: string;
  model: string;
  /** Repeats per case (EVAL_REPEAT). */
  k: number;
  overall: {
    n: number;
    meanAccuracy: number;
    primaryHitRate: number;
    passAllKRate: number;
    /** Cases whose run died on a transport error — a forced 0, not a routing miss. */
    infraFailures: number;
    /** Mean accuracy over the cases that actually completed — the routing signal. */
    meanAccuracyExclInfra: number;
  };
  byLayer: Record<string, RoutingMatrixCell>;
  byDomain: Record<string, RoutingMatrixCell>;
  byDifficulty: Record<string, RoutingMatrixCell>;
  cases: CaseResult[];
  tokens: TokenSummary;
  /** Agent cost / latency of the routing cases, overall and per mode. */
  efficiency: EfficiencyReport;
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

/** Per-case primary-hit rate: the K-run rate if available, else 1/0 from the single run. */
function caseHitRate(c: CaseResult): number {
  return c.consistency?.primaryHitRate ?? (c.routing?.primaryHit ? 1 : 0);
}

function cell(cases: CaseResult[]): RoutingMatrixCell {
  return {
    n: cases.length,
    meanAccuracy: mean(cases.map((c) => c.overall)),
    primaryHitRate: mean(cases.map(caseHitRate)),
  };
}

function groupBy(cases: CaseResult[], key: (c: CaseResult) => string): Record<string, RoutingMatrixCell> {
  const groups = new Map<string, CaseResult[]>();
  for (const c of cases) {
    const k = key(c);
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(c);
  }
  return Object.fromEntries([...groups.entries()].sort().map(([k, v]) => [k, cell(v)]));
}

/** True iff any collected case carries routing info (i.e. the routing suite ran). */
export function hasRoutingCases(cases: CaseResult[]): boolean {
  return cases.some((c) => c.routing);
}

export function buildRoutingReport(allCases: CaseResult[], timestamp: string): RoutingReport {
  const cases = allCases.filter((c) => c.routing);
  const k = Math.max(1, ...cases.map((c) => c.consistency?.k ?? 1));
  const passAllK = cases.map((c) => (c.consistency ? (c.consistency.passAllK ? 1 : 0) : c.routing?.primaryHit ? 1 : 0));

  return {
    timestamp,
    model: AGENT_MODEL,
    k,
    overall: {
      n: cases.length,
      meanAccuracy: mean(cases.map((c) => c.overall)),
      primaryHitRate: mean(cases.map(caseHitRate)),
      passAllKRate: mean(passAllK),
      infraFailures: infraFailures(cases).length,
      meanAccuracyExclInfra: mean(cases.filter((c) => !c.infraFailure).map((c) => c.overall)),
    },
    byLayer: groupBy(cases, (c) => c.routing!.layer),
    byDomain: groupBy(cases, (c) => c.routing!.domain),
    byDifficulty: groupBy(cases, (c) => c.routing!.difficulty),
    cases,
    tokens: summarizeTokens(cases),
    efficiency: buildEfficiencyReport(cases),
  };
}

export function writeRoutingReport(report: RoutingReport): string {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const safeStamp = report.timestamp.replace(/[:.]/g, '-');
  const file = path.join(RESULTS_DIR, `routing-${safeStamp}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  return file;
}

/** The pack's committed routing baseline (pack.ts routingBaselinePath), or null when it has none. */
function loadBaseline(file: string | undefined): RoutingReport | null {
  if (!file || !fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as RoutingReport;
  } catch {
    return null;
  }
}

function matrixRows(m: Record<string, RoutingMatrixCell>) {
  return Object.fromEntries(
    Object.entries(m).map(([k, v]) => [
      k,
      { n: v.n, accuracy: v.meanAccuracy.toFixed(2), primaryHitRate: v.primaryHitRate.toFixed(2) },
    ]),
  );
}

export function printRoutingSummary(report: RoutingReport, baselinePath?: string): void {
  /* eslint-disable no-console */
  console.log(
    `\n=== Table-routing (${report.model}, K=${report.k}) — accuracy ${report.overall.meanAccuracy.toFixed(3)}, ` +
      `primary-hit ${report.overall.primaryHitRate.toFixed(3)}, all-K ${report.overall.passAllKRate.toFixed(3)} (n=${report.overall.n}) ===`,
  );
  if (report.overall.infraFailures > 0) {
    console.log(
      `    ${report.overall.infraFailures} case(s) died on a transport error after ${INFRA_RETRIES} retry(ies); ` +
        `accuracy excluding them: ${report.overall.meanAccuracyExclInfra.toFixed(3)}`,
    );
  }
  console.log('\nBy layer:');
  console.table(matrixRows(report.byLayer));
  console.log('By difficulty:');
  console.table(matrixRows(report.byDifficulty));
  console.log('By domain:');
  console.table(matrixRows(report.byDomain));

  const baseline = loadBaseline(baselinePath);
  const baseById = baseline ? new Map(baseline.cases.map((c) => [c.caseId, c.overall])) : null;
  console.log('Per case:');
  console.table(
    report.cases.map((c) => {
      const prev = baseById?.get(c.caseId);
      const delta = prev !== undefined ? c.overall - prev : undefined;
      return {
        case: c.caseId,
        layer: c.routing!.layer,
        status: c.infraFailure ? 'infra-fail' : c.status,
        accuracy: c.overall.toFixed(2),
        primaryHitRate: caseHitRate(c).toFixed(2),
        modalStability: c.consistency ? c.consistency.modalStability.toFixed(2) : '—',
        routedTo: c.routing!.referencedModels[0] ?? '—',
        // 'wrong-path' means routedTo was only described / read as a dbt file,
        // never queried — the answer came from elsewhere.
        access: c.routing!.primaryAccess ?? '—',
        'Δ base': delta === undefined ? '—' : (delta >= 0 ? '+' : '') + delta.toFixed(2),
        cost: c.efficiency ? formatUsd(c.efficiency.costUsd) : '—',
        tokens: `${formatTokenCount(c.tokens.input)}/${formatTokenCount(c.tokens.output)}`,
        judge: `${formatTokenCount(c.judgeTokens.input)}/${formatTokenCount(c.judgeTokens.output)}`,
      };
    }),
  );

  const t = report.tokens;
  console.log(
    `\nTokens (in/out) — agent: ${formatTokenCount(t.agent.input)}/${formatTokenCount(t.agent.output)} · ` +
      `judge: ${formatTokenCount(t.judge.input)}/${formatTokenCount(t.judge.output)} · ` +
      `total: ${formatTokenCount(t.total.input)}/${formatTokenCount(t.total.output)}`,
  );
  for (const [mode, m] of Object.entries(report.efficiency.byMode)) {
    if (m.n > 0) console.log(`Agent cost, ${mode}: ${formatEfficiencyLine(m, formatDuration)}`);
  }
  if (baseline?.tokens) {
    const dIn = t.total.input - baseline.tokens.total.input;
    const dOut = t.total.output - baseline.tokens.total.output;
    console.log(
      `Δ vs baseline — in: ${dIn >= 0 ? '+' : ''}${formatTokenCount(dIn)}, out: ${dOut >= 0 ? '+' : ''}${formatTokenCount(dOut)}`,
    );
  }

  const infra = infraFailures(report.cases);
  if (infra.length > 0) {
    console.warn(
      `\n⚠️  ${infra.length} case(s) scored 0 on a transport failure, not a routing miss ` +
        `(raise EVAL_INFRA_RETRIES to retry harder):`,
    );
    for (const c of infra) {
      console.warn(`   ${c.caseId}: ${c.error ?? 'unknown error'} (${c.attempts ?? 1} attempt(s))`);
    }
  }

  if (baseById) {
    // Infra failures are excluded: a dropped stream is not a routing regression.
    const regressions = report.cases.filter((c) => {
      if (c.infraFailure) return false;
      const prev = baseById.get(c.caseId);
      return prev !== undefined && c.overall < prev - 0.05;
    });
    if (regressions.length > 0) {
      console.warn(`\n⚠️  ${regressions.length} routing regression(s) vs baseline:`);
      for (const c of regressions) {
        console.warn(`   ${c.caseId}: ${baseById.get(c.caseId)!.toFixed(2)} → ${c.overall.toFixed(2)}`);
      }
    } else {
      console.log('\n✓ No routing regressions vs baseline.');
    }
  } else {
    console.log("\n(no routing-baseline.json yet — promote a good run to the pack's evals/routing-baseline.json)");
  }
  /* eslint-enable no-console */
}
