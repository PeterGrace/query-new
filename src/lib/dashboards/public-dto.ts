import type { ChartConfig, Dashboard, DashboardWidget, Label, WidgetDataSource } from '@/types';

/**
 * What a signed-out viewer of a public dashboard gets (GET /api/dashboards/[id]
 * and /widgets): the rendered data, without the SQL behind it, its data source,
 * its connection or the owner's ids, as decks (toPublicDeckDTO) and workflows do for viewers.
 * Same-org signed-in viewers keep the full shape. Viewers from another org keep SQL
 * and certification staleness, but not identities (toForeignDashboard) or connection ids
 * (withoutConnectionIds on both routes).
 */

export type PublicDashboardWidget = Omit<DashboardWidget, 'query' | 'query_params' | 'data_source' | 'connection_id'>;

export type PublicLabel = Omit<Label, 'owner'>;

/** The widget's own SQL as refresh reads it (widgetSqlSource): its data source's (a tool has none), else the query column. */
export function widgetQueryText(widget: Pick<DashboardWidget, 'query' | 'data_source'>): string | null {
  const source = widget.data_source;
  if (source) return source.kind === 'tool' ? null : source.query;
  return widget.query;
}

export type PublicDashboard<T extends Dashboard = Dashboard> = Omit<
  T,
  'user_id' | 'session_id' | 'widgets' | 'labels' | 'certification_lapse' | 'certification_staleness'
> & {
  widgets?: PublicDashboardWidget[];
  labels?: PublicLabel[];
};

/**
 * A chart's config carries SQL of its own: one query per grain, and the aggregate's.
 * Each grain keeps has_query, since drill-down is offered per grain.
 */
export function configWithoutSql(type: DashboardWidget['type'], config: DashboardWidget['config']): DashboardWidget['config'] {
  if (type !== 'chart') return config;
  const chart = config as ChartConfig;
  const { granularity, aggregate } = chart;
  return {
    ...chart,
    ...(granularity && {
      granularity: { ...granularity, options: granularity.options.map(({ query, ...option }) => ({ ...option, has_query: !!query })) },
    }),
    ...(aggregate && { aggregate: (({ query: _query, ...rest }) => rest)(aggregate) }),
  };
}

export function toPublicDashboardWidget(widget: DashboardWidget): PublicDashboardWidget {
  const { query, query_params: _params, data_source: _source, connection_id: _connection, ...rest } = widget;
  return {
    ...rest,
    config: configWithoutSql(widget.type, widget.config),
    // Drill-down stays offered: it signs the viewer in, then reads the SQL server-side.
    has_query: !!widgetQueryText({ query, data_source: _source }),
  };
}

/**
 * A signed-in viewer from another org reads the widget's SQL, but not which of the owning
 * org's connections it runs on: the column, nor a data source's own id (a stored one of any kind).
 */
export function withoutConnectionIds(widget: DashboardWidget): DashboardWidget {
  const { connection_id: _connection, data_source: source, ...rest } = widget;
  return { ...rest, data_source: withoutSourceConnection(source) };
}

function withoutSourceConnection(source: WidgetDataSource | null): WidgetDataSource | null {
  if (!source || !('connectionId' in source)) return source;
  const { connectionId: _connection, ...rest } = source;
  return rest;
}

/**
 * Stands in for the certifier's user id: the header shows the certified badge
 * when certified_by is set, so it stays truthy without naming anyone.
 */
export const REDACTED_CERTIFIER = 'redacted';

export function toForeignDashboard<T extends Dashboard>(dashboard: T): Omit<T, 'user_id' | 'session_id' | 'labels'> & { labels?: PublicLabel[] } {
  const { user_id: _user, session_id: _session, labels, ...rest } = dashboard;
  return {
    ...rest,
    certified_by: dashboard.certified_by ? REDACTED_CERTIFIER : null,
    ...(labels && { labels: labels.map(({ owner: _owner, ...label }) => label) }),
  };
}

export function toPublicDashboard<T extends Dashboard>(dashboard: T): PublicDashboard<T> {
  // The certification's edit history and due date are for signed-in viewers.
  const {
    user_id: _user,
    session_id: _session,
    certification_lapse: _lapse,
    certification_staleness: _staleness,
    widgets,
    labels,
    ...rest
  } = dashboard;
  return {
    ...rest,
    certified_by: dashboard.certified_by ? REDACTED_CERTIFIER : null,
    ...(widgets && { widgets: widgets.map(toPublicDashboardWidget) }),
    ...(labels && { labels: labels.map(({ owner: _owner, ...label }) => label) }),
  };
}
