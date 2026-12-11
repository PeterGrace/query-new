/**
 * Uniform post-fetch filter layer.
 *
 * Applies dashboard filter predicates to any `{ columns, rows }` result,
 * regardless of source. This is what keeps filters correct for tool sources:
 * a filter that a tool can't honor at fetch time (most can only filter by date)
 * is still applied here, so the filter bar never shows unfiltered data as
 * filtered. Type coercion (string/number/date) lives in one place.
 */
import type { DashboardFilterDefinition, WidgetDataSourceFilterBinding } from '@/types';
import type { Tabular } from './registry';

/** Selections that mean "no constraint". */
function isUnset(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    value === 'ALL' ||
    (Array.isArray(value) && value.length === 0)
  );
}

function looseEq(cell: unknown, value: unknown): boolean {
  if (cell === value) return true;
  return String(cell) === String(value);
}

/** Compare two values numerically, then by date, then lexicographically. */
function compare(cell: unknown, value: unknown): number {
  const cn = Number(cell);
  const vn = Number(value);
  if (Number.isFinite(cn) && Number.isFinite(vn)) return cn - vn;

  const cd = Date.parse(String(cell));
  const vd = Date.parse(String(value));
  if (Number.isFinite(cd) && Number.isFinite(vd)) return cd - vd;

  return String(cell).localeCompare(String(value));
}

function defaultOp(def: DashboardFilterDefinition | undefined): 'eq' | 'in' {
  return def?.type === 'multi_select' ? 'in' : 'eq';
}

/** Resolve a postFilter column to an actual row key, case-insensitively. */
function resolveColumn(columns: string[], name: string): string {
  if (columns.includes(name)) return name;
  const lower = name.toLowerCase();
  return columns.find((c) => c.toLowerCase() === lower) ?? name;
}

function matches(
  cell: unknown,
  value: unknown,
  op: 'eq' | 'in' | 'gte' | 'lt',
): boolean {
  switch (op) {
    case 'in': {
      const arr = Array.isArray(value) ? value : [value];
      if (arr.length === 0) return true;
      return arr.some((v) => looseEq(cell, v));
    }
    case 'gte':
      return compare(cell, value) >= 0;
    case 'lt':
      return compare(cell, value) < 0;
    case 'eq':
    default:
      return looseEq(cell, value);
  }
}

export function applyPostFilters(
  result: Tabular,
  postFilters: WidgetDataSourceFilterBinding[] | undefined,
  filterDefs: DashboardFilterDefinition[],
  filterValues: Record<string, unknown>,
): Tabular {
  if (!postFilters || postFilters.length === 0) return result;

  let rows = result.rows;
  for (const pf of postFilters) {
    const value = filterValues[pf.param];
    if (isUnset(value)) continue;
    const def = filterDefs.find((d) => d.param_name === pf.param);
    const op = pf.op ?? defaultOp(def);
    const col = resolveColumn(result.columns, pf.column);
    rows = rows.filter((row) => matches(row[col], value, op));
  }

  return { columns: result.columns, rows };
}
