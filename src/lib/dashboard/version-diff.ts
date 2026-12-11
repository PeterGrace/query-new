import type {
  ChartConfig,
  DashboardSnapshot,
  DashboardWidget,
  DashboardWidgetType,
  KPIConfig,
  TableData,
} from '@/types';
import { unifiedDiff, type DiffHunk } from '@/lib/org-config/diff';
import { coerceWidgetDataSource } from '@/lib/dashboards/data-sources';
import { granularityQueries } from '@/lib/dashboards/granularity';

// What changed between two dashboard snapshots, for the version history:
// dashboard settings and each widget's SQL, data source and settings as line
// diffs. Only what an author wrote counts: the rows, figures and values a
// refresh rewrites are left out, so a refresh alone shows no changes. A widget
// with no query or data source is skipped by refresh (refresh.ts), so its
// inline data is authored and counts.

export interface SnapshotFieldDiff {
  /** Stable and unique within its group, e.g. "sql", "sql:grain:week"; labels can repeat. */
  key: string;
  /** What the field is, e.g. "Title", "SQL", "SQL (Weekly)", "Settings". */
  label: string;
  hunks: DiffHunk[];
  added: number;
  removed: number;
}

export type WidgetChangeStatus = 'added' | 'removed' | 'changed';

export interface WidgetVersionDiff {
  id: string;
  title: string | null;
  type: DashboardWidgetType;
  status: WidgetChangeStatus;
  fields: SnapshotFieldDiff[];
}

export interface DashboardVersionDiff {
  /** Title, description, filters, layout and widget order of the dashboard itself. */
  dashboard: SnapshotFieldDiff[];
  /** Widgets that were added, removed or changed, in the compared version's order, removed ones last. */
  widgets: WidgetVersionDiff[];
}

/** GET /api/dashboards/[id]/versions/[versionId]/diff. */
export interface DashboardVersionDiffResponse {
  /** The version compared with; null against the live dashboard, or for the oldest version. */
  against: { id: string; version_number: number } | null;
  diff: DashboardVersionDiff;
}

/** Two-space JSON with object keys sorted, so key order never shows as a change. Empty for null or undefined. */
function stableJson(value: unknown): string {
  if (value === null || value === undefined) return '';
  const sortKeys = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort()
          .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
          .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return JSON.stringify(sortKeys(value), null, 2);
}

function isEmptyObject(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0;
}

/** Whether a refresh re-runs the widget's own source (and so rewrites its rows, figures or values). */
function hasDataSource(w: DashboardWidget): boolean {
  return coerceWidgetDataSource({ query: w.query, queryParams: w.query_params, dataSource: w.data_source }) !== null;
}

/**
 * A widget's settings as authored: no SQL (each statement is diffed as its own
 * field), and none of what a refresh rewrites (refresh.ts): the rows, value or
 * figures of a widget with a source (except a metric KPI's comparison), a grain's rows when it has a query, the
 * aggregate's figures when refreshed. A granular chart's top-level rows are
 * left out too: it renders from its grains (resolveChartConfig). A refreshed
 * table's columns are included only with `tableColumns`, see tableColumnsAuthored.
 */
function authoredSettings(w: DashboardWidget, tableColumns: boolean): unknown {
  const config = w.config;
  if (!config) return null;
  const sourced = hasDataSource(w);
  if (w.type === 'chart') {
    const chart = config as ChartConfig;
    const { data, granularity, aggregate, ...rest } = chart;
    const grains = granularity?.options ?? [];
    const aggregateRefreshed = Boolean(aggregate?.query) && (sourced || granularityQueries(chart).length > 0);
    return {
      ...rest,
      ...(!sourced && grains.length === 0 && { data }),
      ...(granularity && {
        granularity: {
          ...granularity,
          options: grains.map(({ data: rows, query, ...option }) => (query ? option : { ...option, data: rows })),
        },
      }),
      ...(aggregate && {
        aggregate: (({ query: _query, values, ...a }) => (aggregateRefreshed ? a : { ...a, values }))(aggregate),
      }),
    };
  }
  if (w.type === 'kpi') {
    if (!sourced) return config;
    // A refresh writes comparisonValue only with no metric, from a second result
    // column (buildWidgetConfig). Known gap: a one-column query never writes it
    // either, but the snapshot doesn't hold the result's columns, so it is left out.
    const { value: _value, comparisonValue, ...rest } = config as KPIConfig;
    return rest.metric ? { ...rest, comparisonValue } : rest;
  }
  if (!sourced) return config;
  // A refreshed table's rows are its query result.
  const { rows: _rows, columns, ...rest } = config as TableData;
  return tableColumns ? { ...rest, columns } : rest;
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Whether refreshing `from` could give `to`'s columns. A refresh keeps the
 * declared columns the result still has, in their order, else takes all the
 * result's (buildWidgetConfig in widget-config.ts). `to`'s rows stand for the
 * result, compared as a set: rows are jsonb, which reorders object keys. With
 * no rows the result's columns are unknown, so any columns could be a refresh's.
 */
function refreshGivesColumns(from: TableData, to: TableData): boolean {
  const resultColumns = new Set((to.rows ?? []).flatMap((row) => Object.keys(row)));
  if (resultColumns.size === 0) return true;
  const columns = to.columns ?? [];
  const kept = (from.columns ?? []).filter((c) => resultColumns.has(c));
  if (kept.length > 0) return sameList(columns, kept);
  return columns.length === resultColumns.size && columns.every((c) => resultColumns.has(c));
}

/**
 * Whether a refreshed table's columns are diffed: always for a widget on one side only,
 * and otherwise unless a refresh of either side explains the other. Both ways,
 * because the restore preview diffs the live dashboard against an older version.
 */
function tableColumnsAuthored(before: DashboardWidget | undefined, after: DashboardWidget): boolean {
  if (before?.type !== 'table' || after.type !== 'table' || !before.config || !after.config) return true;
  const [a, b] = [before.config as TableData, after.config as TableData];
  return !refreshGivesColumns(a, b) && !refreshGivesColumns(b, a);
}

/**
 * A widget's authored state as one comparable string: every field its diff
 * compares, without a refreshed table's columns (compare those pairwise with
 * tableColumnsChanged). Equal keys and no column change mean an empty diff.
 */
export function authoredWidgetKey(w: DashboardWidget): string {
  return JSON.stringify([...widgetFields(w, false)]);
}

/** Whether two versions of a table differ in columns that no refresh explains, as its diff shows them. */
export function tableColumnsChanged(before: DashboardWidget, after: DashboardWidget): boolean {
  if (before.type !== 'table' || after.type !== 'table') return false;
  const columns = (w: DashboardWidget) => JSON.stringify({ columns: (w.config as TableData | null)?.columns });
  return columns(before) !== columns(after) && tableColumnsAuthored(before, after);
}

/** A diffable field: its key (unique, so equal labels can't overwrite each other), label and text. */
type Fields = Map<string, { label: string; text: string }>;

/** The widget's SQL statements: its query (data_source wins over the legacy column), each grain's and the aggregate's. */
function addSqlStatements(fields: Fields, w: DashboardWidget): void {
  const source = w.data_source;
  const query = source ? (source.kind !== 'tool' ? source.query : null) : w.query;
  if (query) fields.set('sql', { label: 'SQL', text: query });
  if (w.type === 'chart' && w.config) {
    const chart = w.config as ChartConfig;
    for (const option of chart.granularity?.options ?? []) {
      if (option.query) fields.set(`sql:grain:${option.key}`, { label: `SQL (${option.label || option.key})`, text: option.query });
    }
    if (chart.aggregate?.query) {
      fields.set('sql:aggregate', { label: `SQL (${chart.aggregate.label || 'aggregate'})`, text: chart.aggregate.query });
    }
  }
}

/** Everything a widget's diff compares. A field missing on one side diffs against empty. */
function widgetFields(w: DashboardWidget, tableColumns: boolean): Fields {
  const fields: Fields = new Map();
  fields.set('title', { label: 'Title', text: w.title ?? '' });
  fields.set('type', { label: 'Type', text: w.type });
  addSqlStatements(fields, w);
  const source = w.data_source;
  if (source?.kind === 'tool') {
    fields.set('data_source', {
      label: 'Data source',
      text: stableJson({ tool: source.tool, args: source.args, argBindings: source.argBindings, postFilters: source.postFilters }),
    });
  }
  const params = source && source.kind !== 'tool' ? source.queryParams : source ? null : w.query_params;
  if (params && !isEmptyObject(params)) fields.set('filter_parameters', { label: 'Filter parameters', text: stableJson(params) });
  fields.set('settings', { label: 'Settings', text: stableJson(authoredSettings(w, tableColumns)) });
  const p = w.position;
  if (p) fields.set('position', { label: 'Position', text: `column ${p.x}, row ${p.y}, ${p.w} wide × ${p.h} high` });
  return fields;
}

function fieldDiff(key: string, label: string, before: string, after: string): SnapshotFieldDiff | null {
  const hunks = unifiedDiff(before, after);
  if (hunks.length === 0) return null;
  const lines = hunks.flatMap((h) => h.lines);
  return {
    key,
    label,
    hunks,
    added: lines.filter((l) => l.kind === 'add').length,
    removed: lines.filter((l) => l.kind === 'remove').length,
  };
}

function diffFields(before: Fields, after: Fields): SnapshotFieldDiff[] {
  const keys = [...after.keys(), ...[...before.keys()].filter((k) => !after.has(k))];
  return keys.flatMap((key) => {
    const old = before.get(key);
    const next = after.get(key);
    // The after side's label names the field; a removed field keeps its old one.
    const diff = fieldDiff(key, next?.label ?? old?.label ?? key, old?.text ?? '', next?.text ?? '');
    return diff ? [diff] : [];
  });
}

function dashboardFields(snapshot: DashboardSnapshot | null): Fields {
  const fields: Fields = new Map();
  if (!snapshot) return fields;
  const d = snapshot.dashboard;
  fields.set('title', { label: 'Title', text: d.title });
  fields.set('description', { label: 'Description', text: d.description ?? '' });
  fields.set('filters', { label: 'Filters', text: (d.filter_definitions ?? []).length > 0 ? stableJson(d.filter_definitions) : '' });
  fields.set('filter_values', { label: 'Filter values', text: isEmptyObject(d.filter_values) ? '' : stableJson(d.filter_values) });
  fields.set('layout', { label: 'Layout', text: stableJson(d.layout_config) });
  return fields;
}

/** The grid's order (DashboardGrid): sort_order, then creation time; id keeps it total. */
function bySortOrder(a: DashboardWidget, b: DashboardWidget): number {
  return (
    a.sort_order - b.sort_order ||
    new Date(a.created_at).getTime() - new Date(b.created_at).getTime() ||
    a.id.localeCompare(b.id)
  );
}

/**
 * The order of the widgets on both sides, one per line by the after side's
 * title (the compared version's; against current, that is the older one). A drag
 * reorder writes only sort_order (reorderWidgets in useDashboard.ts), and
 * restore writes it back. Only relative order counts, so renumbering after an
 * add or remove does not show.
 */
function widgetOrderDiff(before: DashboardWidget[], after: DashboardWidget[]): SnapshotFieldDiff | null {
  const afterById = new Map(after.map((w) => [w.id, w]));
  const beforeIds = new Set(before.map((w) => w.id));
  const order = (widgets: DashboardWidget[]) =>
    [...widgets]
      .sort(bySortOrder)
      .flatMap((w) => {
        const shown = afterById.get(w.id);
        return shown && beforeIds.has(w.id) ? [shown.title || `Untitled ${shown.type}`] : [];
      })
      .join('\n');
  return fieldDiff('widget_order', 'Widget order', order(before), order(after));
}

/** The changes from `before` (null: nothing, as before the first version) to `after`. */
export function diffDashboardSnapshots(before: DashboardSnapshot | null, after: DashboardSnapshot): DashboardVersionDiff {
  const beforeWidgets = new Map((before?.widgets ?? []).map((w) => [w.id, w]));
  const afterIds = new Set(after.widgets.map((w) => w.id));

  const widgets: WidgetVersionDiff[] = [];
  for (const w of [...after.widgets].sort(bySortOrder)) {
    const old = beforeWidgets.get(w.id);
    const tableColumns = tableColumnsAuthored(old, w);
    const fields = diffFields(old ? widgetFields(old, tableColumns) : new Map(), widgetFields(w, tableColumns));
    if (old && fields.length === 0) continue;
    widgets.push({ id: w.id, title: w.title, type: w.type, status: old ? 'changed' : 'added', fields });
  }
  for (const w of [...(before?.widgets ?? [])].sort(bySortOrder)) {
    if (afterIds.has(w.id)) continue;
    widgets.push({ id: w.id, title: w.title, type: w.type, status: 'removed', fields: diffFields(widgetFields(w, true), new Map()) });
  }

  const order = widgetOrderDiff(before?.widgets ?? [], after.widgets);
  const dashboard = diffFields(dashboardFields(before), dashboardFields(after));
  return { dashboard: order ? [...dashboard, order] : dashboard, widgets };
}
