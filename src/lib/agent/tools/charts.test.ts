import { describe, it, expect } from 'vitest';
import { chartTools, executeGenerateChart, generateChartInput, generateChartSchema, SERIES_JSON } from './charts';
import { seriesProblem } from '@/lib/charts/series';
import type { ChartConfig } from '@/types';

describe('generate_chart', () => {
  it('builds a ChartConfig from valid single-series input', () => {
    const args = generateChartSchema.parse({
      data: [{ month: 'Jan', revenue: 100 }, { month: 'Feb', revenue: 120 }],
      chart_type: 'bar',
      x_axis: 'month',
      y_axis: 'revenue',
      title: 'Revenue',
    });
    const { chart } = executeGenerateChart(args);
    expect(chart.type).toBe('bar');
    expect(chart.xAxis).toBe('month');
    expect(chart.yAxis).toBe('revenue');
    expect(chart.data).toHaveLength(2);
    expect(chart.colors?.length ?? 0).toBeGreaterThan(0);
  });

  it('supports multi-series y_axis arrays', () => {
    const args = generateChartSchema.parse({
      data: [{ month: 'Jan', Pro: 1, Team: 2 }],
      chart_type: 'line',
      x_axis: 'month',
      y_axis: ['Pro', 'Team'],
    });
    const { chart } = executeGenerateChart(args);
    expect(chart.yAxis).toEqual(['Pro', 'Team']);
  });

  it('maps named colors to hex', () => {
    const args = generateChartSchema.parse({
      data: [{ x: 'a', y: 1 }],
      chart_type: 'bar',
      x_axis: 'x',
      y_axis: 'y',
      colors: ['green', '#123456'],
    });
    const { chart } = executeGenerateChart(args);
    expect(chart.colors?.[0]).toBe('#10b981');
    expect(chart.colors?.[1]).toBe('#123456');
  });

  it('rejects an invalid chart_type', () => {
    expect(() =>
      generateChartSchema.parse({ data: [], chart_type: 'donut', x_axis: 'x', y_axis: 'y' }),
    ).toThrow();
  });

  it('requires data, chart_type, x_axis, y_axis', () => {
    expect(() => generateChartSchema.parse({ chart_type: 'bar', x_axis: 'x', y_axis: 'y' })).toThrow();
  });

  it('accepts a query_snowflake result {columns, rows} as data', () => {
    const args = generateChartSchema.parse({
      data: { columns: ['month', 'revenue'], rows: [['Jan', 100], ['Feb', 120]] },
      chart_type: 'line',
      x_axis: 'month',
      y_axis: 'revenue',
    });
    const { chart } = executeGenerateChart(args);
    expect(chart.data).toEqual([
      { month: 'Jan', revenue: 100 },
      { month: 'Feb', revenue: 120 },
    ]);
  });
});

describe('generateChartInput', () => {
  const build = (input: unknown) => executeGenerateChart(generateChartSchema.parse(input)).chart;

  it('gives back the input a chart was built from, so it rebuilds the same chart', () => {
    for (const input of [
      { data: [{ m: 'Jan', y: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'y' },
      {
        data: [{ m: 'Jan', a: 1, b: 2 }, { m: 'Feb', a: 3, b: 4 }],
        chart_type: 'area',
        x_axis: 'm',
        y_axis: ['a', 'b'],
        title: 'T',
        colors: ['green', '#123456'],
        stacked: false,
        show_total: true,
        annotations: { reference_lines: [{ y: 2, label: 'goal' }], bands: [{ axis: 'x', from: 'Jan', to: 'Feb' }], events: [{ x: 'Feb' }], highlights: [{ x: 'Jan', series: 'b' }] },
        takeaway: 'Up.',
      },
      {
        data: [{ day: 'Mon', orders: 78, rate: 20 }],
        chart_type: 'bar',
        x_axis: 'day',
        y_axis: ['orders', 'rate'],
        series: [{ key: 'orders', type: 'bar' }, { key: 'rate', type: 'line', axis: 'right' }],
      },
    ]) {
      const chart = build(input);
      expect(build(generateChartInput(chart))).toEqual(chart);
    }
  });

  it("drops a stored series spec's null type and axis, and null entries, which the input schema refuses", () => {
    const chart = { ...build({ data: [{ m: 'Jan', y: 1 }], chart_type: 'line', x_axis: 'm', y_axis: 'y' }), series: [{ key: 'y', type: null, axis: 'right' }, null] } as unknown as ChartConfig;
    expect(generateChartInput(chart).series).toEqual([{ key: 'y', axis: 'right' }]);
    expect(generateChartSchema.safeParse(generateChartInput(chart)).success).toBe(true);
  });
});

describe('generate_chart series (two scales)', () => {
  const data = [{ day: 'Mon', orders: 78, conversion_rate: 20 }, { day: 'Tue', orders: 10, conversion_rate: 55 }];
  const input = { data, chart_type: 'bar', x_axis: 'day', y_axis: ['orders', 'conversion_rate'] };
  const combo = [{ key: 'orders', type: 'bar' }, { key: 'conversion_rate', type: 'line', axis: 'right' }];

  it('carries series through to the ChartConfig', () => {
    const { chart } = executeGenerateChart(generateChartSchema.parse({ ...input, series: combo }));
    expect(chart.series).toEqual(combo);
    expect(seriesProblem(chart)).toBeNull();
  });

  it('leaves series off the ChartConfig when none (or an empty list) is sent', () => {
    expect('series' in executeGenerateChart(generateChartSchema.parse(input)).chart).toBe(false);
    expect('series' in executeGenerateChart(generateChartSchema.parse({ ...input, series: [] })).chart).toBe(false);
  });

  it('rejects a type or axis outside bar/line and left/right', () => {
    expect(() => generateChartSchema.parse({ ...input, series: [{ key: 'orders', type: 'area' }] })).toThrow();
    expect(() => generateChartSchema.parse({ ...input, series: [{ key: 'orders', axis: 'top' }] })).toThrow();
  });

  it('advertises series in the hand-written tool schema', () => {
    expect(chartTools[0].input_schema.properties.series).toBe(SERIES_JSON);
    expect(SERIES_JSON.items.required).toEqual(['key']);
  });

  it('names a series key that is not a y_axis column', () => {
    const { chart } = executeGenerateChart(generateChartSchema.parse({ ...input, series: [{ key: 'rate', axis: 'right' }] }));
    expect(seriesProblem(chart)).toContain('"rate" is not one of the y_axis columns (orders, conversion_rate)');
  });

  it('refuses series on chart types other than bar and line', () => {
    for (const chart_type of ['pie', 'scatter', 'area']) {
      const { chart } = executeGenerateChart(generateChartSchema.parse({ ...input, chart_type, series: combo }));
      expect(seriesProblem(chart)).toContain(`bar and line charts only, not ${chart_type}`);
    }
  });
});
