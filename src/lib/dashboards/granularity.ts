/**
 * Time-bucket toggles for chart widgets (daily / weekly / monthly, à la Grafana).
 *
 * Each grain is a separate query with its own materialized rows. That is
 * deliberate: a distinct-count cannot be rolled up from a finer grain — summing
 * seven daily unique counts double-counts anyone who returned during the week —
 * so switching grain swaps datasets rather than re-aggregating one.
 */
import type { ChartConfig, ChartGranularityOption } from '@/types';

/** The grain that should render, given an optional user selection. */
export function resolveGranularityOption(
  config: ChartConfig,
  requestedKey?: string,
): ChartGranularityOption | undefined {
  const options = config.granularity?.options;
  if (!options?.length) return undefined;
  return (
    options.find((o) => o.key === requestedKey) ??
    options.find((o) => o.key === config.granularity?.active) ??
    options[0]
  );
}

/**
 * Flatten a granular chart to the plain ChartConfig the renderer expects, with
 * the active grain's rows and axes applied. Charts without a granularity block
 * pass through untouched, so every caller can run configs through this blindly.
 */
export function resolveChartConfig(config: ChartConfig, requestedKey?: string): ChartConfig {
  const option = resolveGranularityOption(config, requestedKey);
  if (!option) return config;
  return {
    ...config,
    data: option.data ?? [],
    xAxis: option.xAxis ?? config.xAxis,
    yAxis: option.yAxis ?? config.yAxis,
  };
}

/** True when the widget should render a grain toggle (more than one choice). */
export function hasGranularityToggle(config: ChartConfig): boolean {
  return (config.granularity?.options?.length ?? 0) > 1;
}

/**
 * Per-grain queries to re-run on refresh. Grains without a query keep whatever
 * rows they were created with instead of being blanked out.
 */
export function granularityQueries(config: ChartConfig): { key: string; query: string }[] {
  return (config.granularity?.options ?? [])
    .filter((o): o is ChartGranularityOption & { query: string } => Boolean(o.query))
    .map((o) => ({ key: o.key, query: o.query }));
}
