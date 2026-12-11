import { z } from 'zod';
import { ChartConfig, ChartType } from '@/types';
import { CHART_COLORS } from '@/lib/charts/config';
import { rowsInputJsonSchema, rowsInputSchema, toRowObjects } from './tabular';
import { ANNOTATION_JSON_SCHEMA, chartAnnotationsInputSchema, toChartAnnotations } from '@/lib/story/schema';
import { chartSeriesSpecSchema } from '@/lib/charts/series';

export const generateChartSchema = z.object({
  data: rowsInputSchema
    .transform((value) => toRowObjects(value))
    .describe('Data to visualize: an array of objects, or a run_sql result {columns, rows} as-is'),
  chart_type: z.enum(['line', 'bar', 'pie', 'scatter', 'area']).describe('Type of chart to create'),
  x_axis: z.string().describe('Column name for X axis'),
  y_axis: z.union([z.string(), z.array(z.string())]).describe('Column name(s) for Y axis. Use array for multiple series (grouped/stacked charts)'),
  title: z.string().optional().describe('Chart title'),
  colors: z.array(z.string()).optional().describe('Custom colors for the chart (array of hex codes like ["#10b981", "#3b82f6"])'),
  stacked: z.boolean().optional().describe('For bar/area charts: stack the series on top of each other'),
  show_total: z.boolean().optional().describe('Multi-series line or grouped bar chart whose series split one measure by a dimension: add a Total row to the tooltip'),
  series: z.array(chartSeriesSpecSchema).optional().describe('Bar and line charts only. For measures on different scales (a count and a rate): put the series on axis "right" for a second y axis, and/or give it type "line" on a bar chart for a bar + line combo. Series not listed use chart_type on the left axis.'),
  // Story blocks (STORY_CHART_PROPERTIES): only advertised when they are on,
  // but always accepted.
  annotations: chartAnnotationsInputSchema.optional(),
  takeaway: z.string().trim().min(1).max(200).optional(),
});

/** generate_chart's series property, shared with render_block's slide chart. */
export const SERIES_JSON = {
  type: 'array',
  description: 'Bar and line charts only. For measures on different scales (a count and a rate): axis "right" puts a series on a second y axis, type "line" on a bar chart draws it as a line over the bars. Series not listed use chart_type on the left axis. In a two-axis chart, annotation reference lines and y bands are scaled on the left axis.',
  items: {
    type: 'object',
    properties: {
      key: { type: 'string', description: 'A y_axis column name' },
      type: { type: 'string', enum: ['bar', 'line'], description: 'Defaults to chart_type' },
      axis: { type: 'string', enum: ['left', 'right'], description: 'Defaults to left' },
    },
    required: ['key'],
  },
} as const;

/** generate_chart properties added to its definition in runs with story blocks (see withStoryChartTool). */
export const STORY_CHART_PROPERTIES = {
  annotations: ANNOTATION_JSON_SCHEMA,
  takeaway: {
    type: 'string',
    description: 'One sentence saying what the reader should see, shown under the chart, e.g. "Mobile activation fell 9 pts after the Oct 9 release".',
  },
} as const;

// Tool definition for Claude API
export const chartTools = [
  {
    name: 'generate_chart',
    description: `Create an interactive chart visualization. This is the ONLY way to display charts to the user - matplotlib/Python charts will NOT work.

For MULTI-SERIES charts (grouped bars, stacked bars, multiple lines):
- Pass y_axis as an ARRAY of column names, e.g., ["Pro", "Team", "Enterprise"]
- Each series will get a different color from the palette
- Use stacked: true for stacked bar/area charts
- Use show_total: true when the series split ONE measure by a dimension (sign-ups by device, ARR by plan) and the parts add up to a whole; the tooltip then shows their total. Stacked bars show it automatically. Never for unrelated metrics (revenue and users) or overlapping groups whose values don't sum.
- Data should have one row per x-axis value with columns for each series
- A run_sql result can be passed as data unchanged ({columns, rows}); no need to rewrite it as objects

Example for grouped bar chart showing ARR by plan over time:
- Data: [{"month": "Jan", "Pro": 1000, "Team": 500}, {"month": "Feb", "Pro": 1200, "Team": 600}]
- x_axis: "month"
- y_axis: ["Pro", "Team"]
- chart_type: "bar"

For stacked charts, add stacked: true

For TWO SCALES (a count next to a rate, revenue next to a percentage): keep both columns in y_axis and set series, e.g. series: [{"key": "orders", "type": "bar"}, {"key": "conversion_rate", "type": "line", "axis": "right"}]. Bar and line charts only. Never put unrelated measures on one axis when their ranges differ by orders of magnitude. In a two-axis chart, annotation reference lines and y bands are scaled on the left axis.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        data: rowsInputJsonSchema(
          'Data to visualize: an array of objects, or a run_sql result {columns, rows} passed as-is. For multi-series, include columns for each series.',
        ),
        chart_type: {
          type: 'string',
          enum: ['line', 'bar', 'pie', 'scatter', 'area'],
          description: 'Type of chart to create',
        },
        x_axis: {
          type: 'string',
          description: 'Column name for X axis',
        },
        y_axis: {
          oneOf: [
            { type: 'string' },
            { type: 'array', items: { type: 'string' } },
          ],
          description: 'Column name for Y axis. Use array for multiple series (e.g., ["Pro", "Team", "Enterprise"])',
        },
        title: {
          type: 'string',
          description: 'Chart title',
        },
        colors: {
          type: 'array',
          items: { type: 'string' },
          description: 'Custom colors as hex codes (e.g., ["#10b981", "#3b82f6"]). One color per series.',
        },
        stacked: {
          type: 'boolean',
          description: 'For bar/area charts: stack series on top of each other instead of side-by-side',
        },
        show_total: {
          type: 'boolean',
          description: 'For multi-series line or grouped bar charts whose series split one measure by a dimension: show their total in the tooltip. Automatic for stacked bars.',
        },
        series: SERIES_JSON,
      },
      required: ['data', 'chart_type', 'x_axis', 'y_axis'],
    },
  },
];

// Common color names to hex mapping for convenience
const COLOR_MAP: Record<string, string> = {
  green: '#10b981',
  blue: '#3b82f6',
  red: '#ef4444',
  purple: '#8b5cf6',
  orange: '#f97316',
  yellow: '#eab308',
  pink: '#ec4899',
  cyan: '#06b6d4',
  indigo: '#6366f1',
  teal: '#14b8a6',
};

export function executeGenerateChart(
  args: z.infer<typeof generateChartSchema>
): { chart: ChartConfig } {
  // Process colors - convert color names to hex if needed
  let colors = CHART_COLORS;
  if (args.colors && args.colors.length > 0) {
    colors = args.colors.map(color => {
      const lowerColor = color.toLowerCase();
      return COLOR_MAP[lowerColor] || color; // Use mapped color or original if it's already a hex
    });
  }

  const chartConfig: ChartConfig = {
    type: args.chart_type as ChartType,
    data: args.data as ChartConfig['data'],
    xAxis: args.x_axis,
    yAxis: args.y_axis, // Can be string or string[]
    title: args.title,
    colors,
    stacked: args.stacked,
    ...(args.show_total ? { showTotal: true } : {}),
    ...(args.series?.length ? { series: args.series } : {}),
    ...(args.annotations && Object.keys(toChartAnnotations(args.annotations)).length > 0 && {
      annotations: toChartAnnotations(args.annotations),
    }),
    ...(args.takeaway && { takeaway: args.takeaway }),
  };

  return { chart: chartConfig };
}

/**
 * The generate_chart input a chart it built came from: executeGenerateChart's
 * inverse, so a saved chat chart can go through the checks a new one gets
 * (MCP create_paper's from_session_id). Chat charts all come from it; the
 * fields it never sets (sankey, horizontal, granularity: dashboard charts')
 * are not carried.
 */
export function generateChartInput(chart: ChartConfig) {
  const a = chart.annotations;
  return {
    data: chart.data,
    chart_type: chart.type,
    x_axis: chart.xAxis,
    y_axis: chart.yAxis,
    ...(chart.title != null && { title: chart.title }),
    ...(chart.colors && { colors: chart.colors }),
    ...(chart.stacked != null && { stacked: chart.stacked }),
    ...(chart.showTotal && { show_total: true }),
    // A stored spec can carry null for an absent type or axis (paper payloads), or a null entry; the input schema takes neither.
    ...(Array.isArray(chart.series) && chart.series.length > 0 && {
      series: chart.series.filter(Boolean).map(({ key, type, axis }) => ({ key, ...(type && { type }), ...(axis && { axis }) })),
    }),
    ...(a && {
      annotations: {
        ...(a.referenceLines && { reference_lines: a.referenceLines }),
        ...(a.bands && { bands: a.bands }),
        ...(a.events && { events: a.events }),
        ...(a.highlights && { highlights: a.highlights }),
      },
    }),
    ...(chart.takeaway && { takeaway: chart.takeaway }),
  };
}
