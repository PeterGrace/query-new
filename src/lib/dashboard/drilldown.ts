import { artifacts, dashboardWidgets, dashboards } from '@/lib/db/schema';
import { castRangeDate, replaceParamPlaceholders } from '@/lib/warehouse/parameterize';
import { DIALECTS } from '@/lib/warehouse/dialects';
import type { SqlDialect } from '@/lib/warehouse/types';
import { granularityQueries } from '@/lib/dashboards/granularity';
import { QUERY_MAX_LIMIT } from '@/lib/agent/tools/snowflake';
import { isSqlArtifactType } from '@/lib/artifacts/sql';
import { RANGE_END_PARAM, RANGE_PRESET_KEY, RANGE_START_PARAM, bindRange, widgetTimeRange } from '@/lib/dashboards/time-range';
import { widgetSqlSource } from '@/lib/dashboards/data-sources';
import { ChartConfig, DashboardDrilldownSource, DashboardTimeRange, KPIConfig, TableData } from '@/types';

type DashboardRow = typeof dashboards.$inferSelect;
type WidgetRow = typeof dashboardWidgets.$inferSelect;
type ArtifactInsert = typeof artifacts.$inferInsert;

export interface DashboardDrilldownMetadata {
  dashboard_drilldown_source: DashboardDrilldownSource;
}

/** Throws where the dialect can't hold the string safely in a literal (Dialect.stringLiteral). */
function sqlLiteral(value: unknown, dialect: SqlDialect): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return DIALECTS[dialect].stringLiteral(String(value));
}

function normalizeFilterValues(dashboard: DashboardRow): Record<string, unknown> {
  const filterValues = { ...((dashboard.filterValues as Record<string, unknown>) ?? {}) };
  const filterDefs = (dashboard.filterDefinitions as Array<{
    type?: string;
    param_name?: string;
    possible_values?: string[];
  }> | null) ?? [];

  for (const def of filterDefs) {
    if (def.type !== 'multi_select' || !def.param_name) continue;
    const value = filterValues[def.param_name];
    const isEmpty = value === undefined || value === null || (Array.isArray(value) && value.length === 0);
    if (isEmpty) {
      filterValues[def.param_name] = def.possible_values ?? [];
    }
  }

  return filterValues;
}

/**
 * The widget's SQL with the dashboard's filters inlined as literals, binding
 * what a refresh binds (src/lib/dashboards/refresh.ts): the widget's own
 * query_params, plus :range_start / :range_end from the dashboard's range or
 * the widget's pinned `timeRange`, which wins. `now` resolves a default preset;
 * pass the same one to buildDrilldownSeedMessage.
 *
 * This is the range stored now, not the window the widget's rows came from: a
 * widget whose last refresh failed (or ran under an earlier default preset)
 * keeps older rows. Nothing records per-widget bounds to bind instead.
 *
 * Literals are the `dialect`'s (Snowflake doubles backslashes; Postgres writes
 * E'...' for one). A value the dialect can't quote safely (a backslash on
 * Redshift, DuckDB or MySQL, a quote on Databricks) leaves its placeholder in
 * place: the SQL then isn't re-runnable (buildSeedArtifact), but nothing in
 * the value is read as code.
 */
export function resolveDashboardSql(
  query: string,
  queryParams: Record<string, string> | null | undefined,
  dashboard: DashboardRow,
  timeRange: DashboardTimeRange | undefined,
  now: Date,
  dialect: SqlDialect = 'snowflake',
): string {
  const range = bindRange(normalizeFilterValues(dashboard), timeRange, now);
  const params = { ...range.params, ...(queryParams ?? {}) };
  const filterValues = range.values;

  // Same scanner as parameterizeQuery so the shown SQL matches what ran.
  return replaceParamPlaceholders(
    query,
    (paramName) => Object.hasOwn(params, paramName),
    (paramName) => {
      const value = filterValues[paramName];
      try {
        if (Array.isArray(value)) {
          return value.length > 0 ? value.map((item) => sqlLiteral(item, dialect)).join(', ') : 'NULL';
        }
        const literal = sqlLiteral(value, dialect);
        return paramName === RANGE_START_PARAM || paramName === RANGE_END_PARAM ? castRangeDate(dialect, literal) : literal;
      } catch {
        return `:${paramName}`;
      }
    },
    dialect,
  );
}

export function hasWidgetData(widget: WidgetRow): boolean {
  if (widget.type === 'chart') {
    return ((widget.config as ChartConfig).data ?? []).length > 0;
  }
  if (widget.type === 'table') {
    return ((widget.config as TableData).rows ?? []).length > 0;
  }
  if (widget.type === 'kpi') {
    return (widget.config as KPIConfig).value !== undefined && (widget.config as KPIConfig).value !== null;
  }
  return false;
}

export function buildDrilldownMetadata(
  dashboard: DashboardRow,
  widget: WidgetRow,
): DashboardDrilldownMetadata {
  return {
    dashboard_drilldown_source: {
      dashboard_id: dashboard.id,
      dashboard_title: dashboard.title,
      widget_id: widget.id,
      widget_title: widget.title,
    },
  };
}

export function getDrilldownSourceFromMetadata(metadata: unknown): DashboardDrilldownSource | null {
  if (!metadata || typeof metadata !== 'object') return null;

  const source = (metadata as { dashboard_drilldown_source?: unknown }).dashboard_drilldown_source;
  if (!source || typeof source !== 'object') return null;

  const {
    dashboard_id: dashboardId,
    dashboard_title: dashboardTitle,
    widget_id: widgetId,
    widget_title: widgetTitle,
  } = source as Record<string, unknown>;

  if (
    typeof dashboardId !== 'string' ||
    typeof dashboardTitle !== 'string' ||
    typeof widgetId !== 'string' ||
    (widgetTitle !== null && widgetTitle !== undefined && typeof widgetTitle !== 'string')
  ) {
    return null;
  }

  return {
    dashboard_id: dashboardId,
    dashboard_title: dashboardTitle,
    widget_id: widgetId,
    widget_title: widgetTitle ?? null,
  };
}

/** `now` must be the one `resolvedSql` was resolved with, so the filters shown are the ones bound. */
export function buildDrilldownSeedMessage(
  dashboard: DashboardRow,
  widget: WidgetRow,
  resolvedSql: string,
  now: Date,
): string {
  const rawJson = JSON.stringify(widget.config, null, 2);
  // The SQL refresh runs: data_source first, then the query column.
  const source = widgetSqlSource(widget);
  const queryParams = source?.queryParams ?? null;
  const pinned = widgetTimeRange(widget);
  const bound = bindRange(normalizeFilterValues(dashboard), pinned, now).values;
  // A pinned window replaces the dashboard's preset too, not just its dates.
  const filters = pinned ? { ...bound, [RANGE_PRESET_KEY]: pinned.preset } : bound;

  return [
    `Loaded dashboard context for **${widget.title ?? 'Untitled widget'}** from **${dashboard.title}**.`,
    '',
    'This chat is grounded in the dashboard widget below: its stored SQL, rendered visualization, and raw backing JSON from the dashboard database.',
    '',
    '<details open>',
    '<summary>SQL definition (parameterized)</summary>',
    '',
    '```sql',
    source?.query ?? '',
    '```',
    '',
    '</details>',
    '',
    '<details>',
    '<summary>SQL as run with current filters</summary>',
    '',
    '```sql',
    resolvedSql,
    '```',
    '',
    '</details>',
    '',
    '<details>',
    '<summary>Applied dashboard filters</summary>',
    '',
    '```json',
    JSON.stringify({ query_params: queryParams ?? {}, filter_values: filters }, null, 2),
    '```',
    '',
    '</details>',
    '',
    '<details>',
    '<summary>Raw backing widget JSON</summary>',
    '',
    '```json',
    rawJson,
    '```',
    '',
    '</details>',
  ].join('\n');
}

/** Whether `sql` still has a :name placeholder, which nothing would bind on a re-run. */
function hasPlaceholder(sql: string, dialect: SqlDialect): boolean {
  let found = false;
  replaceParamPlaceholders(
    sql,
    () => {
      found = true;
      return false;
    },
    () => '',
    dialect,
  );
  return found;
}

/**
 * The seed artifact for a drilldown, carrying the widget's SQL as run with the
 * dashboard's filters (`resolvedSql`) so it can be edited and re-run like a
 * chat artifact's. Left without SQL when that wouldn't reproduce the rows: a
 * KPI, a granular chart (its rows come from the active grain's own query), a
 * chart with an aggregate (its figures come from their own query, which a
 * re-run wouldn't refresh), or SQL with a placeholder resolveDashboardSql
 * doesn't fill (one the widget doesn't declare in query_params). `connectionId`
 * is the connection `resolvedSql` was written for, which it re-runs on.
 */
export function buildSeedArtifact(
  widget: WidgetRow,
  sessionId: string,
  messageId: string,
  resolvedSql: string,
  dialect: SqlDialect = 'snowflake',
  // On the widget's connection (W.8), as refresh reads it: its data source's, else the column's.
  connectionId: string | null = widgetSqlSource(widget)?.connectionId ?? null,
): ArtifactInsert | null {
  if (!['chart', 'table', 'kpi'].includes(widget.type)) return null;
  const rerunnable =
    isSqlArtifactType(widget.type) &&
    !(widget.type === 'chart' && granularityQueries(widget.config as ChartConfig).length > 0) &&
    !(widget.type === 'chart' && (widget.config as ChartConfig).aggregate) &&
    !hasPlaceholder(resolvedSql, dialect);
  return {
    sessionId,
    messageId,
    type: widget.type,
    title: widget.title,
    data: widget.config as ChartConfig | TableData | KPIConfig,
    ...(rerunnable && { query: resolvedSql, queryParams: { limit: QUERY_MAX_LIMIT }, connectionId }),
  };
}

