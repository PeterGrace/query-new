// Per-series drawing for bar + line combos and right-hand y axes: the agent
// tools, the dashboard tools, the stored-payload checks and the renderer share it.

import { z } from 'zod';
import type { ChartConfig, ChartSeriesSpec } from '@/types';

/** One ChartSeriesSpec as the tools take it. */
export const chartSeriesSpecSchema = z.object({
  key: z.string().describe('A y_axis column name'),
  type: z.enum(['bar', 'line']).optional().describe('How to draw this series; defaults to chart_type'),
  axis: z.enum(['left', 'right']).optional().describe('Which y axis scales it; defaults to left'),
});

/** As stored in a shared paper document, where an absent field can be null. */
export const storedChartSeriesSpecSchema = chartSeriesSpecSchema.extend({
  type: chartSeriesSpecSchema.shape.type.unwrap().nullish(),
  axis: chartSeriesSpecSchema.shape.axis.unwrap().nullish(),
});

type SeriesChart = Pick<ChartConfig, 'type' | 'yAxis' | 'series' | 'horizontal'>;

function yKeys(yAxis: ChartConfig['yAxis']): string[] {
  return Array.isArray(yAxis) ? yAxis : [yAxis];
}

/**
 * The entries the renderer acts on. Stored configs can carry null for an absent
 * field (paper payloads), and the dashboard API routes store a widget config as
 * sent, so a list can hold nulls, a type or axis outside the enum (which would
 * become an unknown yAxisId), or a column an edit later dropped from yAxis:
 * those entries are ignored rather than crash or switch the chart to a
 * ComposedChart.
 */
function specs(config: Pick<ChartConfig, 'series' | 'yAxis'>): ChartSeriesSpec[] {
  if (!Array.isArray(config.series)) return [];
  const ys = yKeys(config.yAxis);
  return config.series.filter((s): s is ChartSeriesSpec =>
    storedChartSeriesSpecSchema.safeParse(s).success && ys.includes(s.key));
}

/** How a series is drawn: its own type and axis, else the chart's type on the left axis. */
export function seriesDrawing(config: Pick<ChartConfig, 'type' | 'series' | 'yAxis'>, source: string): { type: 'bar' | 'line'; axis: 'left' | 'right' } {
  const spec = specs(config).find((s) => s.key === source);
  return { type: spec?.type ?? (config.type === 'bar' ? 'bar' : 'line'), axis: spec?.axis ?? 'left' };
}

/**
 * Whether the chart needs a ComposedChart: a series drawn as another type than
 * the chart's, or on the right axis. Anything else draws exactly as a chart
 * without `series` (a spec that only repeats the defaults changes nothing).
 */
export function isComposed(config: Pick<ChartConfig, 'type' | 'series' | 'yAxis' | 'horizontal'>): boolean {
  if (config.type !== 'bar' && config.type !== 'line') return false;
  if (config.horizontal) return false;
  return specs(config).some((s) => (s.type != null && s.type !== config.type) || s.axis === 'right');
}

/**
 * Why a chart's series can't be drawn, or null when they can (or there are none).
 * Checks the list as sent, not specs(): an entry the renderer would ignore is
 * still a mistake to report. It refuses everything chartSeriesSpecSchema does
 * (a type or axis outside its enum, null included), so the eval grader, which
 * replays only this, refuses the same dashboard updates as the tool. `axisField` is the y column field as the caller's
 * tool spells it (y_axis for generate_chart, yAxis for dashboard configs).
 */
export function seriesProblem(config: SeriesChart, axisField = 'y_axis'): string | null {
  if (config.series != null && !Array.isArray(config.series)) return 'series must be a list of { key, type?, axis? }.';
  const list: unknown[] = Array.isArray(config.series) ? config.series : [];
  if (list.length === 0) return null;
  if (config.type !== 'bar' && config.type !== 'line') {
    return `series works on bar and line charts only, not ${config.type}.`;
  }
  if (config.horizontal) return 'series does not work on a horizontal bar chart.';
  const ys = yKeys(config.yAxis);
  const seen = new Set<string>();
  for (const entry of list) {
    const { key, type, axis } = (typeof entry === 'object' && entry !== null ? entry : {}) as { key?: unknown; type?: unknown; axis?: unknown };
    if (typeof key !== 'string') return 'each series entry needs a string key.';
    if (type !== undefined && type !== 'bar' && type !== 'line') return `series "${key}" type must be "bar" or "line", not ${JSON.stringify(type)}.`;
    if (axis !== undefined && axis !== 'left' && axis !== 'right') return `series "${key}" axis must be "left" or "right", not ${JSON.stringify(axis)}.`;
    if (!ys.includes(key)) return `series key "${key}" is not one of the ${axisField} columns (${ys.join(', ')}).`;
    if (seen.has(key)) return `series key "${key}" is listed twice.`;
    seen.add(key);
  }
  // Keys are distinct y columns by now: every column listed, all on the right,
  // leaves an empty left axis gutter beside the data.
  if (list.length === ys.length && list.every((entry) => (entry as { axis?: unknown }).axis === 'right')) {
    return 'at least one series must stay on the left axis.';
  }
  return null;
}
