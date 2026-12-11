import { z } from 'zod';
import type { ChartAnnotations, ChartConfig } from '@/types';

// Validation for what the model sends: chart annotations (generate_chart and
// slide charts) and the parts of story blocks. Strings are bounded because
// they render as-is next to the data; every one is React text, never HTML.

/**
 * Most annotations of each kind on one chart, for every path that stores
 * them (generate_chart, slide charts, dashboard widgets): the chart lays
 * their labels out in a bounded strip.
 */
export const ANNOTATION_LIMITS = { referenceLines: 4, bands: 3, events: 6, highlights: 6, label: 80 } as const;

const label = z.string().trim().min(1).max(ANNOTATION_LIMITS.label);
const xValue = z.union([z.string().max(80), z.number()]);

export const chartAnnotationsInputSchema = z
  .object({
    reference_lines: z.array(z.object({ y: z.number(), label: label.optional() })).max(ANNOTATION_LIMITS.referenceLines).optional(),
    bands: z
      .array(z.object({ axis: z.enum(['x', 'y']), from: xValue, to: xValue, label: label.optional() }))
      .max(ANNOTATION_LIMITS.bands)
      .optional(),
    events: z.array(z.object({ x: xValue, label: label.optional() })).max(ANNOTATION_LIMITS.events).optional(),
    highlights: z
      .array(z.object({ x: xValue, series: z.string().optional(), label: label.optional() }))
      .max(ANNOTATION_LIMITS.highlights)
      .optional(),
  })
  .strict();

export type ChartAnnotationsInput = z.infer<typeof chartAnnotationsInputSchema>;

export function toChartAnnotations(input: ChartAnnotationsInput): ChartAnnotations {
  return {
    ...(input.reference_lines?.length && { referenceLines: input.reference_lines }),
    ...(input.bands?.length && { bands: input.bands }),
    ...(input.events?.length && { events: input.events }),
    ...(input.highlights?.length && { highlights: input.highlights }),
  };
}

export const ANNOTATION_JSON_SCHEMA = {
  type: 'object',
  description:
    'Point the reader at what matters. x values must be values of the x_axis column exactly as in the data; y values are in the plotted units (with series on a right axis, reference lines and y bands are in the left axis units). Line, area and vertical bar charts only.',
  properties: {
    reference_lines: {
      type: 'array',
      description: 'Horizontal lines: a target, benchmark or prior level.',
      items: { type: 'object', properties: { y: { type: 'number' }, label: { type: 'string' } }, required: ['y'] },
    },
    bands: {
      type: 'array',
      description: 'Shaded ranges: axis "y" for a normal range, axis "x" for a period.',
      items: {
        type: 'object',
        properties: {
          axis: { type: 'string', enum: ['x', 'y'] },
          from: { type: ['string', 'number'] },
          to: { type: ['string', 'number'] },
          label: { type: 'string' },
        },
        required: ['axis', 'from', 'to'],
      },
    },
    events: {
      type: 'array',
      description: 'Vertical markers at an x value: a release, incident or price change.',
      items: { type: 'object', properties: { x: { type: ['string', 'number'] }, label: { type: 'string' } }, required: ['x'] },
    },
    highlights: {
      type: 'array',
      description: 'Points to call out. series: the y column (defaults to the first).',
      items: {
        type: 'object',
        properties: { x: { type: ['string', 'number'] }, series: { type: 'string' }, label: { type: 'string' } },
        required: ['x'],
      },
    },
  },
} as const;

const ANNOTATABLE: ReadonlySet<ChartConfig['type']> = new Set(['line', 'area', 'bar']);

/** Why a chart's annotations can't be drawn, or null when they can. */
export function annotationProblem(chart: ChartConfig): string | null {
  const a = chart.annotations;
  if (!a) return null;
  if (!ANNOTATABLE.has(chart.type) || chart.horizontal) {
    return 'annotations work on line, area and vertical bar charts only.';
  }
  const xs = new Set(chart.data.map((row) => String(row[chart.xAxis])));
  const sample = [...xs].slice(0, 5).map((x) => JSON.stringify(x)).join(', ');
  const missing = [
    ...(a.events ?? []).map((e) => e.x),
    ...(a.highlights ?? []).map((h) => h.x),
    ...(a.bands ?? []).filter((b) => b.axis === 'x').flatMap((b) => [b.from, b.to]),
  ].filter((x) => !xs.has(String(x)));
  if (missing.length > 0) {
    return `annotation x value ${JSON.stringify(missing[0])} is not a value of the "${chart.xAxis}" column (values look like ${sample}).`;
  }
  const ys = Array.isArray(chart.yAxis) ? chart.yAxis : [chart.yAxis];
  const badSeries = (a.highlights ?? []).find((h) => h.series !== undefined && !ys.includes(h.series));
  if (badSeries) return `highlight series "${badSeries.series}" is not one of the y_axis columns (${ys.join(', ')}).`;
  return null;
}
