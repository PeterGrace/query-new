import { canonicalToolName, RUN_SQL_TOOL } from '../agent/tool-names';
import { columnPattern } from './matchers';
import { DEFAULT_TOLERANCE, type EvalTrace, type GradeResult, type KpiExpectation, type RunReferenceSql } from './types';

/** A run_sql result as the trace carries it: an object, or its JSON (an error is a plain string). */
function queryResult(result: unknown): { columns: string[]; rows: Record<string, unknown>[] } | null {
  let r = result;
  if (typeof r === 'string') {
    try {
      r = JSON.parse(r);
    } catch {
      return null;
    }
  }
  const rec = r as { columns?: unknown; rows?: unknown } | null;
  if (!rec || !Array.isArray(rec.columns) || !Array.isArray(rec.rows)) return null;
  return { columns: rec.columns.map(String), rows: rec.rows as Record<string, unknown>[] };
}

/**
 * The figure the run computed for `kpi`: the value in the last one-row
 * run_sql result that has a column matching `kpi.column`. Taken from the
 * tool result, not the prose, so rounding or wording in the reply can't move the
 * grade. A result with several rows is ambiguous for a single figure, so it is
 * skipped (a later trend query may reuse the KPI's column name) and refused only
 * when no one-row result matches.
 */
export function extractKpiValue(trace: EvalTrace, kpi: KpiExpectation): { value: number; column: string } | { error: string } {
  let multiRow: { error: string } | undefined;
  const pattern = columnPattern(kpi.column);
  for (const call of [...trace.toolCalls].reverse()) {
    if (canonicalToolName(call.name) !== RUN_SQL_TOOL) continue;
    const result = queryResult(call.result);
    const column = result?.columns.find((c) => pattern.test(c));
    if (!result || !column) continue;
    if (result.rows.length !== 1) {
      multiRow ??= { error: `last result with ${column} has ${result.rows.length} rows, expected 1` };
      continue;
    }
    const raw = result.rows[0][column];
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isFinite(value)) return { error: `${column} is not a number: ${JSON.stringify(raw)}` };
    return { value, column };
  }
  return multiRow ?? { error: `no ${RUN_SQL_TOOL} result has a column matching ${pattern}` };
}

/** Why a KPI's string column pattern doesn't compile, or null when it does. */
function invalidColumnPattern(kpi: Pick<KpiExpectation, 'column'>): string | null {
  try {
    columnPattern(kpi.column);
    return null;
  } catch (err) {
    return `invalid column pattern ${kpi.column}: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** Whether `actual` is within either bound of `expected`. */
export function withinTolerance(actual: number, expected: number, tolerance: KpiExpectation['tolerance']): boolean {
  const diff = Math.abs(actual - expected);
  const abs = tolerance?.abs;
  const rel = abs === undefined && tolerance?.rel === undefined ? DEFAULT_TOLERANCE : tolerance?.rel;
  return (abs !== undefined && diff <= abs) || (rel !== undefined && diff <= rel * Math.abs(expected));
}

/**
 * A reference query's figure when its KPI has no `extract` (a case written as
 * data): the first row's column matching the KPI's, else its first column
 * (evals.yaml's documented reading, docs/EVALS_YAML.md).
 */
export function defaultKpiExtract(kpi: Pick<KpiExpectation, 'column'>, rows: Record<string, unknown>[]): number {
  const row = rows[0];
  if (!row) return NaN;
  const pattern = columnPattern(kpi.column);
  const keys = Object.keys(row);
  const key = keys.find((k) => pattern.test(k)) ?? keys[0];
  const raw = key === undefined ? undefined : row[key];
  return typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
}

/** A KPI left ungraded, and why. `errored`: its reference query ran and failed, or returned no number; otherwise there was nowhere to run it. */
export interface UngradedKpi {
  name: string;
  reason: string;
  errored?: true;
}

/** The warning an ungraded KPI is stored with (gradeTrace, the harness's results); isErroredKpiWarning reads it back. */
export function ungradedKpiWarning(k: UngradedKpi): string {
  return `KPI ${k.name} ${k.errored ? 'errored' : 'skipped'} — ${k.reason}`;
}

/** True for ungradedKpiWarning's warning of an errored KPI, so the results page titles it apart from skipped checks. */
export function isErroredKpiWarning(warning: string): boolean {
  return /^KPI [\s\S]+? (errored|skipped) — /.exec(warning)?.[1] === 'errored';
}

/** Thrown by a reference-SQL runner with nowhere to run a query: its KPI is skipped, not errored. */
export class NoReferenceWarehouseError extends Error {
  override name = 'NoReferenceWarehouseError';
}

/** True when a case has KPIs and every one errored: no KPI was graded, by the fixture's fault, so the case errors rather than reads partial. */
export function everyKpiErrored(kpis: readonly unknown[], ungraded: UngradedKpi[]): boolean {
  return kpis.length > 0 && ungraded.length === kpis.length && ungraded.every((k) => k.errored);
}

/**
 * Each KPI's ground truth: its fixed value, or its reference query's result.
 * Null, and listed in `ungraded` with the reason, when the query can't run here
 * (no warehouse, none for its connection), fails, or its extract isn't a finite
 * number (e.g. an empty result): the fixture's fault, not the agent's, so that
 * KPI alone is left ungraded rather than scored 0, and the others still grade.
 * A query that ran and failed, or gave no number, is marked `errored`.
 */
export async function resolveKpiTruths(runReferenceSql: RunReferenceSql | null, kpis: KpiExpectation[]): Promise<{ truths: (number | null)[]; ungraded: UngradedKpi[] }> {
  const settled = await Promise.allSettled(
    kpis.map(async (k) => {
      if (k.value !== undefined) return k.value;
      // gradeKpis fails this KPI alone, so it isn't ungraded.
      if (!k.referenceSql.extract && invalidColumnPattern(k)) return null;
      if (!runReferenceSql) throw new NoReferenceWarehouseError('no Snowflake connection');
      const { sql, connection } = k.referenceSql;
      const rows = await (connection === undefined ? runReferenceSql(sql) : runReferenceSql(sql, connection));
      const truth = k.referenceSql.extract ? k.referenceSql.extract(rows) : defaultKpiExtract(k, rows);
      if (!Number.isFinite(truth)) throw new Error(`reference for ${k.name} is not a number: ${truth}`);
      return truth;
    }),
  );
  const ungraded: UngradedKpi[] = [];
  const truths = settled.map((s, i) => {
    if (s.status === 'fulfilled') return s.value;
    const reason = s.reason instanceof Error ? s.reason.message : String(s.reason);
    ungraded.push({ name: kpis[i].name, reason, ...(!(s.reason instanceof NoReferenceWarehouseError) && { errored: true as const }) });
    return null;
  });
  return { truths, ungraded };
}

function format(n: number, unit?: string): string {
  return `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ''}`;
}

/** True when a KPI check was graded and any figure missed: such a run fails, whatever its other dimensions. */
export function kpiCheckFailed(grades: GradeResult[]): boolean {
  return grades.some((g) => g.dimension === 'kpi' && g.score < 1);
}

/** Score = share of gradeable KPIs within tolerance; null when none could be graded. */
export function gradeKpis(kpis: KpiExpectation[], trace: EvalTrace, truths: (number | null)[]): GradeResult | null {
  const checks: GradeResult['checks'] = [];
  kpis.forEach((kpi, i) => {
    const invalid = invalidColumnPattern(kpi);
    if (invalid) {
      checks.push({ name: `kpi ${kpi.name}`, passed: false, detail: invalid });
      return;
    }
    const truth = truths[i];
    if (truth === null) return;
    const got = extractKpiValue(trace, kpi);
    if ('error' in got) {
      checks.push({ name: `kpi ${kpi.name}`, passed: false, detail: `${got.error}; reference ${format(truth, kpi.unit)}` });
      return;
    }
    const asPercent =
      kpi.ratio === true &&
      !withinTolerance(got.value, truth, kpi.tolerance) &&
      withinTolerance(got.value, truth * 100, kpi.tolerance?.abs === undefined ? kpi.tolerance : { ...kpi.tolerance, abs: kpi.tolerance.abs * 100 });
    const passed = asPercent || withinTolerance(got.value, truth, kpi.tolerance);
    const reference = asPercent ? `${format(truth * 100, kpi.unit)} (read as a percentage)` : format(truth, kpi.unit);
    checks.push({
      name: `kpi ${kpi.name}`,
      passed,
      detail: `${got.column}=${format(got.value, kpi.unit)}, reference ${reference}`,
    });
  });
  if (checks.length === 0) return null;
  return { dimension: 'kpi', score: checks.filter((c) => c.passed).length / checks.length, checks };
}
