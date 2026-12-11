// Adapts our stored ChartConfig to the shape shadcn/ui charts expect.
//
// shadcn charts colour series through CSS variables (`--color-<key>`) scoped to
// the chart container, and look up labels in a config keyed the same way. Our
// series keys are raw warehouse column names ("Net Revenue ($)", "user count"),
// which are not valid CSS identifiers, so each series is re-keyed to a slot id
// (s0, s1, ...) and the original name travels as the label.

import type { ChartConfig as ShadcnChartConfig } from '@/components/ui/chart';
import type { ChartConfig, ChartData } from '@/types';
import { isSafeCssValue } from '@/lib/org-config/css-value';
import { CHART_COLORS_DARK, CHART_COLORS_LIGHT } from './config';

export interface AdaptedSeries {
  /** CSS-safe key used as the recharts dataKey and in `var(--color-<key>)`. */
  key: string;
  /** The column name as it appears in the stored config. */
  source: string;
}

export interface AdaptedChart {
  chartConfig: ShadcnChartConfig;
  series: AdaptedSeries[];
  /** Rows with series values copied under their slot keys. */
  data: ChartData[];
  /** For pie charts: the per-row slice key, exposed on each row as `__slice`. */
  sliceKey?: string;
}

export const SLICE_FIELD = '__slice';
// recharts reads a slice's colour from its row's `fill` — the shadcn convention.
export const FILL_FIELD = 'fill';

type ColorEntry = { color: string } | { theme: { light: string; dark: string } };

/**
 * A palette slot as a shadcn colour entry: its light and dark steps, or the
 * org's branding.chartPalette colour (one value for both themes) when set.
 */
export function paletteColor(slot: number, orgPalette: readonly string[] = []): ColorEntry {
  if (orgPalette.length > 0) return { color: orgPalette[slot % orgPalette.length] };
  return {
    theme: {
      light: CHART_COLORS_LIGHT[slot % CHART_COLORS_LIGHT.length],
      dark: CHART_COLORS_DARK[slot % CHART_COLORS_DARK.length],
    },
  };
}

/** The built-in palette slot of a stored colour; -1 when it isn't one (a deliberate override). */
export function paletteSlot(color: string): number {
  return CHART_COLORS_LIGHT.findIndex((c) => c.toLowerCase() === color.toLowerCase());
}

/**
 * Colour for a series. The palette supplies separate light and dark steps and
 * the CSS picks between them, so the colour is right on first paint.
 *
 * generate_chart and the dashboard tools write the light palette into
 * `config.colors` by default, so nearly every stored chart carries it. A value
 * that is a palette colour is read back as its slot — otherwise every one of
 * those charts would show light-mode steps in dark mode. Anything else is a
 * deliberate override, used as-is in both themes. It is written into a
 * <style> element (ChartStyle), and widget configs come from any dashboard
 * editor or the model, so one that is not a string, or could end the rule or
 * load a URL, falls back to the palette.
 */
function colorEntry(config: ChartConfig, entity: string, index: number, orgPalette: readonly string[]): ColorEntry {
  const override = config.seriesColors?.[entity] ?? config.colors?.[index % config.colors.length];
  if (typeof override !== 'string' || !isSafeCssValue(override)) return paletteColor(index, orgPalette);
  const slot = paletteSlot(override);
  return slot === -1 ? { color: override } : paletteColor(slot, orgPalette);
}

/**
 * Whether the tooltip gets a Total row: a bar or line chart whose series are a
 * split of one measure. Stacked bars are a split by construction; anything else
 * must say so, because a chart of unrelated metrics (revenue and users) has no
 * meaningful sum.
 */
export function showsTotal(config: ChartConfig, seriesCount: number): boolean {
  if (seriesCount < 2) return false;
  if (config.type === 'bar') return Boolean(config.stacked || config.showTotal);
  return config.type === 'line' && Boolean(config.showTotal);
}

/** Sum of the given series in one row; null when none of them is a number. */
export function sumSeries(row: Record<string, unknown>, keys: string[]): number | null {
  let total: number | null = null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'number' && Number.isFinite(value)) total = (total ?? 0) + value;
  }
  return total;
}

/**
 * A series value as the chart plots it. Warehouse rows keep a decimal or integer
 * that doesn't fit a double as its exact text (warehouse/normalize.ts), so one
 * column can mix numbers and numeric strings; the chart reads both as numbers.
 * The optional `(?:\.\d*)?` group keeps a long digit run from backtracking
 * quadratically when it fails to match (this runs per cell during render).
 */
function seriesValue<T>(value: T): T | number {
  if (typeof value !== 'string' || !/^\s*[+-]?(\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?\s*$/i.test(value)) return value;
  const n = Number(value);
  return Number.isFinite(n) ? n : value;
}

export function adaptChartConfig(config: ChartConfig, orgPalette: readonly string[] = []): AdaptedChart {
  const yKeys = Array.isArray(config.yAxis) ? config.yAxis : [config.yAxis];

  if (config.type === 'pie') {
    // Pie slices are rows, not series: each row gets its own slot and colour.
    const valueKey = yKeys[0];
    const chartConfig: ShadcnChartConfig = { value: { label: valueKey } };
    const data = config.data.map((row, index) => {
      const key = `p${index}`;
      const name = String(row[config.xAxis]);
      chartConfig[key] = { label: name, ...colorEntry(config, name, index, orgPalette) };
      return { ...row, value: seriesValue(row[valueKey]), [SLICE_FIELD]: key, [FILL_FIELD]: `var(--color-${key})` };
    });
    return { chartConfig, series: [{ key: 'value', source: valueKey }], data, sliceKey: SLICE_FIELD };
  }

  const series = yKeys.map((source, index) => ({ key: `s${index}`, source }));
  const chartConfig: ShadcnChartConfig = {};
  series.forEach(({ key, source }, index) => {
    chartConfig[key] = { label: source, ...colorEntry(config, source, index, orgPalette) };
  });

  const data = config.data.map((row) => {
    const next: ChartData = { ...row };
    for (const { key, source } of series) {
      if (source in row) next[key] = seriesValue(row[source]);
    }
    return next;
  });

  return { chartConfig, series, data };
}
