/**
 * Dashboard-wide time range.
 *
 * The range lives in the dashboard's `filter_values` under reserved keys, so it
 * persists, round-trips through the refresh endpoint, and binds into widget SQL
 * through the existing named-parameter path — no separate plumbing.
 *
 * Widget queries opt in by referencing :range_start / :range_end. The range sets
 * the WINDOW; a chart's granularity toggle only sets the BUCKET SIZE inside it.
 */

import type { ChartConfig, DashboardTimeRange } from '@/types';

export const RANGE_START_PARAM = 'range_start';
export const RANGE_END_PARAM = 'range_end';
export const RANGE_PRESET_KEY = 'range_preset';

export type RangePreset =
  | { key: string; label: string; days: number }
  | { key: string; label: string; months: number };

/**
 * Trailing windows ending on the last complete day. Day/week presets count
 * days; month-and-longer presets step back whole calendar months so "Last
 * month" on Aug 3 starts Jul 4 rather than drifting by the month's length.
 *
 * Only the week presets are whole weeks. Week buckets are trailing 7-day blocks
 * anchored at the range end, so on the month-based presets the oldest weekly
 * bucket can be partial. Month buckets can likewise be partial at either edge;
 * that is inherent to bucketing calendar months inside an arbitrary window.
 */
export const RANGE_PRESETS: RangePreset[] = [
  { key: '1d', label: 'Last day', days: 1 },
  { key: '7d', label: 'Last week', days: 7 },
  { key: '14d', label: 'Last 2 weeks', days: 14 },
  { key: '1m', label: 'Last month', months: 1 },
  { key: '3m', label: 'Last quarter', months: 3 },
  { key: '6m', label: 'Last 6 months', months: 6 },
  { key: '1y', label: 'Last year', months: 12 },
];

export const DEFAULT_RANGE_PRESET = '1m';

/** Keys from the previous week-aligned preset set, still stored on older dashboards. */
const LEGACY_PRESET_KEYS: Record<string, string> = {
  '28d': '1m',
  '91d': '3m',
  '182d': '6m',
  '364d': '1y',
};

export function findPreset(presetKey: string): RangePreset | undefined {
  return RANGE_PRESETS.find((p) => p.key === presetKey);
}

export type ResolvedRange = DashboardTimeRange;

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Same day-of-month `months` earlier, clamped to that month's last day. */
function subtractMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() - months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)));
}

/**
 * Turn a preset into concrete dates. `end` is yesterday rather than today: the
 * current day is always partial and would render as a fake cliff at the right
 * edge. Queries clamp this again against the data's own last complete day.
 */
export function resolvePreset(presetKey: string, now: Date = new Date()): ResolvedRange {
  const preset =
    findPreset(LEGACY_PRESET_KEYS[presetKey] ?? presetKey) ?? findPreset(DEFAULT_RANGE_PRESET)!;
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  end.setUTCDate(end.getUTCDate() - 1);
  let start: Date;
  if ('months' in preset) {
    start = subtractMonths(end, preset.months);
    start.setUTCDate(start.getUTCDate() + 1);
  } else {
    start = new Date(end);
    start.setUTCDate(start.getUTCDate() - (preset.days - 1));
  }
  return { preset: preset.key, start: toIsoDate(start), end: toIsoDate(end) };
}

/** Read the active range out of a dashboard's filter values. */
export function readRange(
  filterValues: Record<string, unknown> | null | undefined,
  now: Date = new Date(),
): ResolvedRange {
  const values = filterValues ?? {};
  const start = values[RANGE_START_PARAM];
  const end = values[RANGE_END_PARAM];
  const preset = values[RANGE_PRESET_KEY];

  if (typeof start === 'string' && typeof end === 'string') {
    return {
      preset: typeof preset === 'string' ? preset : 'custom',
      start,
      end,
    };
  }
  return resolvePreset(typeof preset === 'string' ? preset : DEFAULT_RANGE_PRESET, now);
}

const MONTH = '(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)';
const UNIT = '(day|week|month|quarter|year|fiscal year)s?';

// Wording that pins a widget to its own window instead of the dashboard's picker.
// Grains ("daily", "weekly", "monthly") are bucket sizes, not windows, and don't match.
const TIMEFRAME_PATTERNS: RegExp[] = [
  /\b(current|today|yesterday|latest|all[- ]time|lifetime|to date|since)\b/i,
  new RegExp(`\\b(this|last|previous|prior|past|trailing|rolling)\\s+(\\d+\\s+)?${UNIT}\\b`, 'i'),
  /\b(ytd|mtd|qtd|wtd)\b/i,
  /\b\d+\s*(d|w|mo|days?|weeks?|months?|quarters?|years?)\b/i,
  /\b(19|20)\d{2}\b/,
  /\bfy\s?\d{2,4}\b/i,
  /\bq[1-4]\b/i,
  new RegExp(`\\b${MONTH}\\b`, 'i'),
  // A cohort basis ("cohorts with 12 full months"): the cohort set is the window.
  new RegExp(`\\bcohorts?\\s+with\\s+\\d+\\s+(full|complete)\\s+${UNIT}`, 'i'),
];

/**
 * The timeframe a widget title names, if any ("Current ARR", "Signups — last 7
 * days", "Revenue FY2025", "Retention (cohorts with 12 full months)"). A widget
 * that names one keeps its own window; every other widget's SQL has to follow
 * the dashboard's range picker.
 */
export function titleTimeframe(title: string | null | undefined): string | null {
  if (!title) return null;
  for (const pattern of TIMEFRAME_PATTERNS) {
    const m = pattern.exec(title);
    if (m) return m[0];
  }
  return null;
}

/** Merge a range selection back into filter values, leaving other filters alone. */
export function writeRange(
  filterValues: Record<string, unknown> | null | undefined,
  range: ResolvedRange,
): Record<string, unknown> {
  return {
    ...(filterValues ?? {}),
    [RANGE_PRESET_KEY]: range.preset,
    [RANGE_START_PARAM]: range.start,
    [RANGE_END_PARAM]: range.end,
  };
}

/** The window a widget pins for itself (a chart's config.timeRange), which wins over the dashboard's. */
export function widgetTimeRange(widget: { type: string; config: unknown }): DashboardTimeRange | undefined {
  return widget.type === 'chart' ? (widget.config as ChartConfig).timeRange : undefined;
}

/**
 * Filter values and param declarations that make :range_start / :range_end
 * always bind. A dashboard whose range was never touched has no bounds stored,
 * so they are resolved from the stored (or default) preset — otherwise a widget
 * written against the range would ship its placeholders to Snowflake literally
 * and fail until someone happened to open the picker.
 *
 * `override` is a widget's pinned window (config.timeRange), which wins over the
 * dashboard's.
 */
export function bindRange(
  filterValues: Record<string, unknown> | null | undefined,
  override?: DashboardTimeRange,
  now: Date = new Date(),
): { values: Record<string, unknown>; params: Record<string, string> } {
  const range = override ?? readRange(filterValues, now);
  return {
    values: {
      ...(filterValues ?? {}),
      [RANGE_START_PARAM]: range.start,
      [RANGE_END_PARAM]: range.end,
    },
    params: { [RANGE_START_PARAM]: RANGE_START_PARAM, [RANGE_END_PARAM]: RANGE_END_PARAM },
  };
}
