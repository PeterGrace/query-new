/**
 * Builds a widget's rendered config (ChartConfig | KPIConfig | TableData) from a
 * tabular query/tool result. Shared by the refresh route and the widget create/
 * update tools so a widget is populated identically however it's produced.
 */
import type { ChartConfig, KPIConfig, TableData } from '@/types';

export type Tabular = { columns: string[]; rows: Record<string, unknown>[] };

/** Coerce a row cell to a finite number, or null if it isn't numeric. */
function toNumber(v: unknown): number | null {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/** Reduce raw rows to a single KPI value per the widget's aggregation spec. */
function aggregateRows(
  rows: Record<string, unknown>[],
  metric: NonNullable<KPIConfig['metric']>,
): number {
  if (metric.aggregation === 'count') return rows.length;
  const col = metric.column;
  const nums = col
    ? rows.map((r) => toNumber(r[col])).filter((n): n is number => n !== null)
    : [];
  if (nums.length === 0) return 0;
  switch (metric.aggregation) {
    case 'sum':
      return nums.reduce((a, b) => a + b, 0);
    case 'avg':
      return nums.reduce((a, b) => a + b, 0) / nums.length;
    case 'min':
      return Math.min(...nums);
    case 'max':
      return Math.max(...nums);
  }
}

/**
 * Rebuild a granular chart from per-grain query results. Grains that weren't
 * re-run (no query, or a failed fetch) keep their existing rows rather than
 * being blanked, so one broken grain can't empty the whole widget.
 */
export function buildGranularChartConfig(
  currentConfig: ChartConfig,
  resultsByKey: Record<string, Tabular>,
): ChartConfig {
  const granularity = currentConfig.granularity;
  if (!granularity) return currentConfig;
  return {
    ...currentConfig,
    granularity: {
      ...granularity,
      options: granularity.options.map((option) => {
        const result = resultsByKey[option.key];
        if (!result) return option;
        return { ...option, data: result.rows as { [key: string]: string | number }[] };
      }),
    },
  };
}

export function buildWidgetConfig(
  type: string,
  currentConfig: ChartConfig | KPIConfig | TableData,
  result: Tabular,
): ChartConfig | KPIConfig | TableData {
  switch (type) {
    case 'chart': {
      const chartConfig = currentConfig as ChartConfig;
      return {
        ...chartConfig,
        data: result.rows as { [key: string]: string | number }[],
      };
    }
    case 'kpi': {
      const kpiConfig = currentConfig as KPIConfig;

      // Tool sources return raw rows with no aggregation step, so a `metric`
      // declares how to reduce them to the single KPI value (count/sum/avg/...).
      if (kpiConfig.metric) {
        if (result.rows.length === 0 && kpiConfig.metric.aggregation !== 'count') {
          return kpiConfig;
        }
        return { ...kpiConfig, value: aggregateRows(result.rows, kpiConfig.metric) };
      }

      // No metric: assume the source already aggregated to a single row (the
      // Snowflake `SELECT COUNT(*)` path) — take the first cell as the value and
      // an optional second cell as the comparison.
      const firstRow = result.rows[0];
      if (!firstRow) return kpiConfig;
      const valueKey = result.columns[0];
      const updated: KPIConfig = { ...kpiConfig, value: firstRow[valueKey] as string | number };
      if (result.columns.length > 1) {
        const compKey = result.columns[1];
        updated.comparisonValue = firstRow[compKey] as string | number;
      }
      return updated;
    }
    case 'table': {
      // Preserve a curated column subset the widget already declares (as long as
      // those columns exist in the result); otherwise fall back to all columns.
      const cur = currentConfig as TableData;
      const declared = Array.isArray(cur?.columns)
        ? cur.columns.filter((c) => result.columns.includes(c))
        : [];
      // Spread first so filter/search/expandable settings survive a refresh.
      return {
        ...cur,
        columns: declared.length > 0 ? declared : result.columns,
        rows: result.rows,
      } as TableData;
    }
    default:
      return currentConfig;
  }
}
