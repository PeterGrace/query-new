import { z } from 'zod';
import type { StoryBlock, StoryColumn, StoryTable } from '@/lib/story/types';
import { annotationProblem } from '@/lib/story/schema';
import { seriesProblem } from '@/lib/charts/series';
import { executeGenerateChart, generateChartInput, generateChartSchema, SERIES_JSON, STORY_CHART_PROPERTIES } from './charts';
import { rowsInputJsonSchema, rowsInputSchema, toRowObjects } from './tabular';

// render_block: the non-chart story blocks drawn under a chat reply with its
// charts (src/lib/story). Offered only in runs with story blocks on (run.ts),
// where generate_chart also gains annotations and a takeaway.

export const RENDER_BLOCK_TOOL_NAME = 'render_block';

/** Inline tables are for the few rows a story needs, not for dumping results. */
export const MAX_TABLE_ROWS = 25;
const MAX_TABLE_COLUMNS = 8;

const text = (max: number) => z.string().trim().min(1).max(max);
const format = z.enum(['number', 'currency', 'percent']);

const tileSchema = z.object({
  label: text(60),
  // Described as TILE_JSON is, for the MCP paper tools, which advertise this schema.
  value: z.union([z.number(), z.string().max(40)]).describe('The figure. Percent values in percent units: 31.2 for 31.2%.'),
  format: format.optional(),
  delta: z
    .object({
      value: z.number(),
      unit: z.enum(['percent', 'points', 'absolute']),
      label: text(40).optional().describe('e.g. "vs Sep"'),
    })
    .optional()
    .describe('Change vs a comparison period. unit: "percent" = relative change, "points" = percentage points, "absolute" = same units as value.'),
  good: z.enum(['up', 'down', 'neutral']).optional().describe('Which direction is good news (churn: "down"). Default "up".'),
  sparkline: z.array(z.number()).min(2).max(120).optional(),
});
const tilesSchema = z.array(tileSchema).min(1).max(4);

const columnSchema = z.object({
  key: z.string().min(1),
  label: text(60).optional(),
  format: z.enum(['number', 'currency', 'percent', 'text']).optional(),
  bar: z.boolean().optional(),
  diverging: z.boolean().optional(),
});

const tableSchema = z.object({
  data: rowsInputSchema.transform((value) => toRowObjects(value)),
  columns: z.array(columnSchema).min(1).max(MAX_TABLE_COLUMNS).optional(),
  highlight_rows: z.array(z.number().int().min(0)).max(MAX_TABLE_ROWS).optional(),
});

const visualSchema = z.discriminatedUnion('type', [
  generateChartSchema.extend({ type: z.literal('chart') }),
  z.object({ type: z.literal('kpis'), tiles: tilesSchema }),
  z.object({ type: z.literal('table'), table: tableSchema }),
]);

export const renderBlockSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('kpis'), title: text(80).optional(), tiles: tilesSchema }),
  z.object({ kind: z.literal('table'), title: text(80).optional(), table: tableSchema, caption: text(200).optional() }),
  z.object({
    kind: z.literal('callout'),
    tone: z.enum(['insight', 'caveat', 'data_quality']),
    title: text(80).optional(),
    body: text(400),
  }),
  z.object({
    kind: z.literal('slide'),
    kicker: text(40).optional(),
    headline: text(120),
    visual: visualSchema,
    notes: z.array(text(200)).min(1).max(4),
    source: text(120).optional(),
  }),
]);

const TILE_JSON = {
  type: 'object',
  properties: {
    label: { type: 'string' },
    value: { type: ['number', 'string'], description: 'The figure. Percent values in percent units: 31.2 for 31.2%.' },
    format: { type: 'string', enum: ['number', 'currency', 'percent'] },
    delta: {
      type: 'object',
      description: 'Change vs a comparison period. unit: "percent" = relative change, "points" = percentage points, "absolute" = same units as value.',
      properties: {
        value: { type: 'number' },
        unit: { type: 'string', enum: ['percent', 'points', 'absolute'] },
        label: { type: 'string', description: 'e.g. "vs Sep"' },
      },
      required: ['value', 'unit'],
    },
    good: { type: 'string', enum: ['up', 'down', 'neutral'], description: 'Which direction is good news (churn: "down"). Default "up".' },
    sparkline: { type: 'array', items: { type: 'number' }, description: 'The recent trend, oldest first (2-120 points).' },
  },
  required: ['label', 'value'],
};

const TABLE_JSON = {
  type: 'object',
  description: `At most ${MAX_TABLE_ROWS} rows and ${MAX_TABLE_COLUMNS} columns: take the top rows in SQL or the script.`,
  properties: {
    data: rowsInputJsonSchema('Rows: an array of objects, or a run_sql result {columns, rows} as-is.'),
    columns: {
      type: 'array',
      description: 'Columns to show, in order (default: every column of data).',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          label: { type: 'string' },
          format: { type: 'string', enum: ['number', 'currency', 'percent', 'text'] },
          bar: { type: 'boolean', description: 'Inline bar scaled to the column maximum.' },
          diverging: { type: 'boolean', description: 'Negatives red, positives green (deltas, growth).' },
        },
        required: ['key'],
      },
    },
    highlight_rows: { type: 'array', items: { type: 'integer' }, description: 'Row indexes to emphasise.' },
  },
  required: ['data'],
};

export const renderBlockTool = {
  name: RENDER_BLOCK_TOOL_NAME,
  description: `Show a story block (KPI tiles, table, callout or slide) to the user, under your reply with your charts.

Blocks and charts appear in the order the calls finish, so make them read as a story from top to bottom: headline KPIs, then the key evidence, then detail, then caveats. Await them one after another.

Kinds:
- kpis: 1-4 headline figures with delta vs a prior period and an optional sparkline.
- table: a short ranked or comparison table with inline bars and coloured deltas.
- callout: tone "insight" (the one thing to remember), "caveat" (a limit on the conclusion) or "data_quality" (late, partial or suspect data).
- slide: an action-title headline (the conclusion, not the topic), one visual (chart with the generate_chart fields, kpis or table) and 1-4 short notes beside it, like a presentation slide. Use it for the key evidence.

Compute values in the script from full query results (deltas, sparklines, top rows) and pass them in; never retype figures. Your written answer stays as usual: blocks illustrate it, they don't replace it.`,
  input_schema: {
    type: 'object' as const,
    properties: {
      kind: { type: 'string', enum: ['kpis', 'table', 'callout', 'slide'] },
      title: { type: 'string', description: 'kpis / table / callout: short heading.' },
      tiles: { type: 'array', items: TILE_JSON, description: 'kpis: 1-4 tiles.' },
      table: TABLE_JSON,
      caption: { type: 'string', description: 'table: one line under it.' },
      tone: { type: 'string', enum: ['insight', 'caveat', 'data_quality'], description: 'callout.' },
      body: { type: 'string', description: 'callout: 1-2 sentences.' },
      kicker: { type: 'string', description: 'slide: small label above the headline, e.g. "Activation".' },
      headline: { type: 'string', description: 'slide: the conclusion as a sentence.' },
      visual: {
        type: 'object',
        description: 'slide: { type: "chart", ...generate_chart fields } | { type: "kpis", tiles } | { type: "table", table }.',
        properties: {
          type: { type: 'string', enum: ['chart', 'kpis', 'table'] },
          data: rowsInputJsonSchema('chart: rows, as for generate_chart.'),
          chart_type: { type: 'string', enum: ['line', 'bar', 'pie', 'scatter', 'area'] },
          x_axis: { type: 'string' },
          y_axis: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
          title: { type: 'string' },
          stacked: { type: 'boolean' },
          show_total: { type: 'boolean' },
          series: SERIES_JSON,
          ...STORY_CHART_PROPERTIES,
          tiles: { type: 'array', items: TILE_JSON },
          table: TABLE_JSON,
        },
        required: ['type'],
      },
      notes: { type: 'array', items: { type: 'string' }, description: 'slide: 1-4 short notes shown beside the visual.' },
      source: { type: 'string', description: 'slide: where the data comes from, e.g. "fct_orders, Oct 2026".' },
    },
    required: ['kind'],
  },
};

type TableInput = z.infer<typeof tableSchema>;

function toStoryTable(input: TableInput): StoryTable | string {
  const rows = input.data as Record<string, unknown>[];
  if (rows.length === 0) return 'the table has no rows.';
  if (rows.length > MAX_TABLE_ROWS) {
    return `the table has ${rows.length} rows; inline tables show at most ${MAX_TABLE_ROWS}. Keep the rows the story needs (top N, plus a total if useful).`;
  }
  const present = Object.keys(rows[0]);
  const columns: StoryColumn[] = input.columns ?? present.slice(0, MAX_TABLE_COLUMNS).map((key) => ({ key }));
  const unknown = columns.find((c) => !present.includes(c.key));
  if (unknown) return `column "${unknown.key}" is not in the data (columns: ${present.join(', ')}).`;
  const highlightRows = input.highlight_rows?.filter((i) => i < rows.length);
  // Keep only what the table shows: the block is stored on the reply and
  // served by share links, so undisplayed columns would leak and bloat it.
  const shown = rows.map((row) => Object.fromEntries(columns.map((c) => [c.key, row[c.key]])));
  return { columns, rows: shown, ...(highlightRows?.length && { highlightRows }) };
}

/** The block for a render_block call, or why it can't be drawn. */
export function executeRenderBlock(input: z.infer<typeof renderBlockSchema>): { block: StoryBlock } | { error: string } {
  switch (input.kind) {
    case 'kpis':
      return { block: { kind: 'kpis', ...(input.title && { title: input.title }), tiles: input.tiles } };
    case 'callout':
      return { block: { kind: 'callout', tone: input.tone, ...(input.title && { title: input.title }), body: input.body } };
    case 'table': {
      const table = toStoryTable(input.table);
      if (typeof table === 'string') return { error: table };
      return {
        block: { kind: 'table', ...(input.title && { title: input.title }), table, ...(input.caption && { caption: input.caption }) },
      };
    }
    case 'slide': {
      const { visual } = input;
      let slideVisual: Extract<StoryBlock, { kind: 'slide' }>['visual'];
      if (visual.type === 'chart') {
        const { type: _type, ...chartArgs } = visual;
        const { chart } = executeGenerateChart(chartArgs);
        const problem = seriesProblem(chart) ?? annotationProblem(chart);
        if (problem) return { error: problem };
        slideVisual = { type: 'chart', chart };
      } else if (visual.type === 'kpis') {
        slideVisual = { type: 'kpis', tiles: visual.tiles };
      } else {
        const table = toStoryTable(visual.table);
        if (typeof table === 'string') return { error: table };
        slideVisual = { type: 'table', table };
      }
      return {
        block: {
          kind: 'slide',
          ...(input.kicker && { kicker: input.kicker }),
          headline: input.headline,
          visual: slideVisual,
          notes: input.notes,
          ...(input.source && { source: input.source }),
        },
      };
    }
  }
}

/** The render_block input a block it built came from: executeRenderBlock's inverse, as generateChartInput is generate_chart's. */
export function renderBlockInput(block: StoryBlock) {
  const table = (t: StoryTable) => ({ data: t.rows, columns: t.columns, ...(t.highlightRows && { highlight_rows: t.highlightRows }) });
  const title = block.title != null && { title: block.title };
  switch (block.kind) {
    case 'kpis':
      return { kind: block.kind, ...title, tiles: block.tiles };
    case 'callout':
      return { kind: block.kind, tone: block.tone, ...title, body: block.body };
    case 'table':
      return { kind: block.kind, ...title, table: table(block.table), ...(block.caption && { caption: block.caption }) };
    case 'slide': {
      const { visual } = block;
      return {
        kind: block.kind,
        ...(block.kicker && { kicker: block.kicker }),
        headline: block.headline,
        visual: visual.type === 'chart' ? { type: visual.type, ...generateChartInput(visual.chart) } : visual.type === 'kpis' ? { type: visual.type, tiles: visual.tiles } : { type: visual.type, table: table(visual.table) },
        notes: block.notes,
        ...(block.source && { source: block.source }),
      };
    }
  }
}

/** What the model reads back after a block is drawn. */
export function renderedBlockText(block: StoryBlock): string {
  const what = block.kind === 'slide' ? `slide "${block.headline}"` : block.title ? `${block.kind} "${block.title}"` : `${block.kind} block`;
  return `Rendered ${what}. It is shown to the user under your reply.`;
}
