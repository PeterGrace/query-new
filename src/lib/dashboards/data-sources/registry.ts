/**
 * Data-source adapter registry: every non-Snowflake tool that can back a
 * refreshable dashboard widget. Each connector declares the adapters for its
 * own tools (`dataSources`, src/lib/agent/connectors); this module collects
 * them. Nothing else in the refresh path is source-specific.
 */
import { ANALYSIS_CONNECTORS } from '@/lib/agent/connectors/analysis';
import { DASHBOARD_SURFACE, surfaceConnectorTypes } from '@/lib/agent/connectors/surfaces';
import type { DataSourceAdapter } from './adapter';

export type { Tabular, PushDownRole, DataSourceAdapter } from './adapter';

// In the order the dashboard agent sees the tools. A connector off the
// dashboard surface contributes none: the agent couldn't call the tool to
// build the widget.
const adapters: DataSourceAdapter[] = surfaceConnectorTypes(DASHBOARD_SURFACE).flatMap(
  (type) => ANALYSIS_CONNECTORS.find((c) => c.type === type)?.dataSources ?? [],
);

export const DASHBOARD_DATA_SOURCES: Record<string, DataSourceAdapter> =
  Object.fromEntries(adapters.map((a) => [a.tool, a]));

/** Tool names eligible to back a dashboard widget. */
export const DASHBOARD_DATA_SOURCE_TOOLS = adapters.map((a) => a.tool);

export function getDataSourceAdapter(tool: string): DataSourceAdapter | undefined {
  return DASHBOARD_DATA_SOURCES[tool];
}
