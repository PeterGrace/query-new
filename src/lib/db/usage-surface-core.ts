import type { RunSurface } from '@/lib/agent/run-surface';

// Display grouping for /usage. Kept in TS rather than a SQL CASE so the queries
// stay a plain GROUP BY surface and regrouping never touches SQL. Pure: the
// client-side UsageDashboard imports it.
export const SURFACE_GROUPS = {
  Chat: ['chat'],
  Dashboards: ['dashboard', 'drilldown', 'certification'],
  Workflows: ['workflow', 'builder'],
  Papers: ['paper'],
  MCP: ['mcp'],
  Slack: ['slack'],
  Monitors: ['monitor'],
} as const satisfies Record<string, readonly RunSurface[]>;

export type SurfaceGroup = keyof typeof SURFACE_GROUPS;

export const SURFACE_GROUP_ORDER = Object.keys(SURFACE_GROUPS) as SurfaceGroup[];

// Fixed palette slots so a group keeps its hue across charts. MCP stays on 5
// to match the MCP Tool Calls chart; Chat keeps the old "UI" slot 2. Slots
// past the shared palette's six take USAGE_EXTRA_COLORS.
export const SURFACE_GROUP_SLOTS: Record<SurfaceGroup, number> = {
  Chat: 2,
  Dashboards: 0,
  Workflows: 3,
  Papers: 4,
  MCP: 5,
  Slack: 1,
  Monitors: 6,
};

// Usage-only colours for slots 6 and up, light and dark steps. Not added to
// the shared palette (src/lib/charts/config.ts): a seventh hue there would
// recolour every chart with more than six series. A neutral slate, so it
// stays apart from the six hues for every kind of colour vision.
export const USAGE_EXTRA_COLORS = {
  light: ['#6b7280'],
  dark: ['#9ca3af'],
} as const;

export interface SurfaceRow {
  date: string;
  surface: RunSurface;
  value: number;
}

export type SurfaceTrendPoint = { date: string } & Record<SurfaceGroup, number>;

const GROUP_BY_SURFACE = new Map<RunSurface, SurfaceGroup>(
  SURFACE_GROUP_ORDER.flatMap((g) => SURFACE_GROUPS[g].map((s) => [s, g] as const)),
);

// null for eval: eval runs never count toward usage.
export function surfaceGroup(surface: RunSurface): SurfaceGroup | null {
  return GROUP_BY_SURFACE.get(surface) ?? null;
}

function emptyPoint(date: string): SurfaceTrendPoint {
  return { date, Chat: 0, Dashboards: 0, Workflows: 0, Papers: 0, MCP: 0, Slack: 0, Monitors: 0 };
}

// `dates` is the zero-filled series from the SQL (trendSeries), so every bucket
// appears even when it has no runs.
export function foldSurfaceRows(rows: SurfaceRow[], dates: string[]): SurfaceTrendPoint[] {
  const byDate = new Map(dates.map((d) => [d, emptyPoint(d)]));
  for (const row of rows) {
    const group = surfaceGroup(row.surface);
    const point = byDate.get(row.date);
    if (!group || !point) continue;
    point[group] += row.value;
  }
  return dates.map((d) => byDate.get(d)!);
}

// Groups with any activity in range, so a surface with no traffic (Slack today)
// does not draw a flat line.
export function activeGroups(points: SurfaceTrendPoint[]): SurfaceGroup[] {
  return SURFACE_GROUP_ORDER.filter((g) => points.some((p) => p[g] > 0));
}
