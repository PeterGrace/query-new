import { z } from 'zod';
import type { DataBlockKind } from './types';
import { storedChartSeriesSpecSchema } from '@/lib/charts/series';

// The shape each data block kind draws. A block's payload lives in the shared
// document, where an editor's update can hold any JSON: readers check it
// before drawing or serializing it. Optional fields allow null, which every
// renderer treats as absent.

const row = z.record(z.string(), z.unknown());
const format = z.enum(['number', 'currency', 'percent']);

const chartSchema = z.object({
  type: z.enum(['line', 'bar', 'pie', 'scatter', 'area', 'sankey']),
  data: z.array(row),
  xAxis: z.string(),
  yAxis: z.union([z.string(), z.array(z.string())]),
  title: z.string().nullish(),
  takeaway: z.string().nullish(),
  colors: z.array(z.string()).nullish(),
  // A malformed list is unreadable here, not a crash in the renderer.
  series: z.array(storedChartSeriesSpecSchema).nullish(),
  sankey: z.object({ sourceKey: z.string(), targetKey: z.string(), valueKey: z.string() }).nullish(),
});

const tileSchema = z.object({
  label: z.string(),
  value: z.union([z.number(), z.string()]),
  format: format.nullish(),
  delta: z.object({ value: z.number(), unit: z.enum(['percent', 'points', 'absolute']), label: z.string().nullish() }).nullish(),
  good: z.enum(['up', 'down', 'neutral']).nullish(),
  sparkline: z.array(z.number()).nullish(),
});

const storyTableSchema = z.object({
  columns: z.array(z.object({
    key: z.string(),
    label: z.string().nullish(),
    format: z.enum(['number', 'currency', 'percent', 'text']).nullish(),
    bar: z.boolean().nullish(),
    diverging: z.boolean().nullish(),
  })),
  rows: z.array(row),
  highlightRows: z.array(z.number()).nullish(),
});

const title = z.string().nullish();

const storySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('kpis'), title, tiles: z.array(tileSchema) }),
  z.object({ kind: z.literal('table'), title, table: storyTableSchema, caption: z.string().nullish() }),
  z.object({ kind: z.literal('callout'), title, tone: z.enum(['insight', 'caveat', 'data_quality']), body: z.string() }),
  z.object({
    kind: z.literal('slide'),
    title,
    kicker: z.string().nullish(),
    headline: z.string(),
    visual: z.discriminatedUnion('type', [
      z.object({ type: z.literal('chart'), chart: chartSchema }),
      z.object({ type: z.literal('kpis'), tiles: z.array(tileSchema) }),
      z.object({ type: z.literal('table'), table: storyTableSchema }),
    ]),
    notes: z.array(z.string()),
    source: z.string().nullish(),
  }),
]);

const tableSchema = z.object({
  columns: z.array(z.string()),
  rows: z.array(row),
  rowCount: z.number(),
  truncated: z.boolean().nullish(),
});

const SCHEMAS: Record<DataBlockKind, z.ZodType> = { chart: chartSchema, story: storySchema, table: tableSchema };

export function isDataBlockKind(kind: unknown): kind is DataBlockKind {
  return kind === 'chart' || kind === 'story' || kind === 'table';
}

/** Whether a payload has the shape its kind draws. Null (a SQL block not run yet, an empty block) does. */
export function isReadablePayload(kind: unknown, payload: unknown): boolean {
  if (!isDataBlockKind(kind)) return false;
  return payload == null || SCHEMAS[kind].safeParse(payload).success;
}
