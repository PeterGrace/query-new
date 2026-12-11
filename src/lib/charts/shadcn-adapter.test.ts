import { describe, expect, it } from 'vitest';
import { adaptChartConfig, FILL_FIELD, showsTotal, SLICE_FIELD, sumSeries } from './shadcn-adapter';
import { formatAxisLabel, formatCompactNumber } from './format';
import { CHART_COLORS_DARK, CHART_COLORS_LIGHT } from './config';
import type { ChartConfig } from '@/types';

const base: ChartConfig = {
  type: 'area',
  xAxis: 'day',
  yAxis: ['Net Revenue ($)', 'user count'],
  data: [
    { day: '2026-03-01', 'Net Revenue ($)': 10, 'user count': 3 },
    { day: '2026-03-02', 'Net Revenue ($)': 12, 'user count': 5 },
  ],
};

describe('adaptChartConfig', () => {
  it('re-keys series to CSS-safe slots and keeps the column name as the label', () => {
    const { series, chartConfig, data } = adaptChartConfig(base);
    expect(series).toEqual([
      { key: 's0', source: 'Net Revenue ($)' },
      { key: 's1', source: 'user count' },
    ]);
    expect(chartConfig.s0.label).toBe('Net Revenue ($)');
    expect(data[1]).toMatchObject({ day: '2026-03-02', s0: 12, s1: 5 });
  });

  it('uses the validated palette with separate light and dark steps', () => {
    const { chartConfig } = adaptChartConfig(base);
    expect(chartConfig.s1).toMatchObject({
      theme: { light: CHART_COLORS_LIGHT[1], dark: CHART_COLORS_DARK[1] },
    });
  });

  it('colours by entity when seriesColors names the series', () => {
    const { chartConfig } = adaptChartConfig({ ...base, seriesColors: { 'user count': '#123456' } });
    expect(chartConfig.s1).toMatchObject({ color: '#123456' });
    expect(chartConfig.s0).toHaveProperty('theme');
  });

  it('reads the default palette written by the agent tools as theme slots', () => {
    const { chartConfig } = adaptChartConfig({ ...base, colors: [...CHART_COLORS_LIGHT] });
    expect(chartConfig.s1).toMatchObject({
      theme: { light: CHART_COLORS_LIGHT[1], dark: CHART_COLORS_DARK[1] },
    });
  });

  it("uses the org's chartPalette for palette slots, including stored default colours", () => {
    const org = ['#111111', '#222222', '#333333'];
    expect(adaptChartConfig(base, org).chartConfig.s1).toEqual({ label: 'user count', color: '#222222' });
    expect(adaptChartConfig({ ...base, colors: [...CHART_COLORS_LIGHT] }, org).chartConfig.s0).toMatchObject({ color: '#111111' });
    expect(adaptChartConfig({ ...base, colors: ['#ff0000'] }, org).chartConfig.s0).toMatchObject({ color: '#ff0000' });
  });

  it('keeps a non-palette colour as a fixed override', () => {
    const { chartConfig } = adaptChartConfig({ ...base, colors: ['#ff0000', '#00ff00'] });
    expect(chartConfig.s0).toEqual({ label: 'Net Revenue ($)', color: '#ff0000' });
  });

  it('falls back to the palette for a colours entry that ends the <style> rule', () => {
    const { chartConfig } = adaptChartConfig({ ...base, colors: ['red;}</style><style>body{display:none}'] });
    expect(chartConfig.s0).toMatchObject({ theme: { light: CHART_COLORS_LIGHT[0], dark: CHART_COLORS_DARK[0] } });
  });

  it('falls back to the palette for a colours entry that loads a url()', () => {
    const { chartConfig } = adaptChartConfig({ ...base, colors: ['red', 'url(https://example.com/x)'] });
    expect(chartConfig.s1).toMatchObject({ theme: { light: CHART_COLORS_LIGHT[1], dark: CHART_COLORS_DARK[1] } });
  });

  it('falls back to the palette for a seriesColors entry that ends the <style> rule', () => {
    const { chartConfig } = adaptChartConfig({ ...base, seriesColors: { 'user count': 'red;} body{display:none' } });
    expect(chartConfig.s1).toMatchObject({ theme: { light: CHART_COLORS_LIGHT[1], dark: CHART_COLORS_DARK[1] } });
  });

  it('falls back to the palette for a seriesColors entry that is not a string', () => {
    const seriesColors = { 'user count': 42 } as unknown as ChartConfig['seriesColors'];
    const { chartConfig } = adaptChartConfig({ ...base, seriesColors });
    expect(chartConfig.s1).toMatchObject({ theme: { light: CHART_COLORS_LIGHT[1], dark: CHART_COLORS_DARK[1] } });
  });

  it('normalises a single yAxis string', () => {
    const { series } = adaptChartConfig({ ...base, yAxis: 'user count' });
    expect(series).toEqual([{ key: 's0', source: 'user count' }]);
  });

  it('gives each pie slice its own slot, colour variable and label', () => {
    const { chartConfig, data, sliceKey } = adaptChartConfig({
      type: 'pie',
      xAxis: 'country',
      yAxis: 'users',
      data: [
        { country: 'United States', users: 40 },
        { country: 'Spain', users: 10 },
      ],
    });
    expect(sliceKey).toBe(SLICE_FIELD);
    expect(data[1]).toMatchObject({ value: 10, [SLICE_FIELD]: 'p1', [FILL_FIELD]: 'var(--color-p1)' });
    expect(chartConfig.p0.label).toBe('United States');
  });

  it('plots and totals exact-text decimals from warehouse rows as numbers, and leaves other text alone', () => {
    const { data, series } = adaptChartConfig({
      type: 'bar',
      stacked: true,
      xAxis: 'day',
      yAxis: ['a', 'b', 'c'],
      data: [{ day: '2026', a: '1.000000000000000001', b: 2, c: 'n/a' }],
    });
    expect(data[0]).toMatchObject({ day: '2026', s0: 1, s1: 2, s2: 'n/a', a: '1.000000000000000001' });
    expect(sumSeries(data[0], series.map((s) => s.key))).toBe(3);
    expect(adaptChartConfig({ type: 'pie', xAxis: 'k', yAxis: 'v', data: [{ k: 'x', v: '9007199254740993' }] }).data[0].value).toBe(9007199254740992);
    expect(adaptChartConfig({ ...base, data: [{ day: 'd', 'Net Revenue ($)': 'NaN', 'user count': 'inf' }] }).data[0]).toMatchObject({ s0: 'NaN', s1: 'inf' });
  });

  it('reads numeric text in linear time, so a long non-numeric digit run cannot stall the render', () => {
    const cell = '1'.repeat(20_000) + 'x';
    const started = performance.now();
    const { data } = adaptChartConfig({ ...base, data: [{ day: 'd', 'Net Revenue ($)': cell, 'user count': 1 }] });
    expect(performance.now() - started).toBeLessThan(100);
    expect(data[0].s0).toBe(cell);
    for (const text of ['1.', '.5', '+3', '1E-5', ' 2 ']) {
      expect(adaptChartConfig({ ...base, data: [{ day: 'd', 'Net Revenue ($)': text, 'user count': 1 }] }).data[0].s0).toBe(Number(text));
    }
  });
});

describe('formatAxisLabel', () => {
  it('shortens ISO dates without shifting the day', () => {
    expect(formatAxisLabel('2026-03-05')).toBe('Mar 5');
    expect(formatAxisLabel('2026-03-05T00:00:00.000Z')).toBe('Mar 5');
  });

  it('passes other values through', () => {
    expect(formatAxisLabel('Q1 2026')).toBe('Q1 2026');
    expect(formatAxisLabel(42)).toBe('42');
  });
});

describe('formatCompactNumber', () => {
  it('abbreviates large values and drops trailing zeros', () => {
    expect(formatCompactNumber(1_500_000)).toBe('1.5M');
    expect(formatCompactNumber(-48_000)).toBe('-48K');
    expect(formatCompactNumber(1.5)).toBe('1.5');
    expect(formatCompactNumber(0.25)).toBe('0.25');
    expect(formatCompactNumber(3)).toBe('3');
  });
});

describe('showsTotal', () => {
  const split: ChartConfig = { ...base, type: 'bar', yAxis: ['desktop', 'mobile'] };

  it('shows it for stacked bars without a flag', () => {
    expect(showsTotal({ ...split, stacked: true }, 2)).toBe(true);
  });

  it('needs the flag for grouped bars and lines', () => {
    expect(showsTotal(split, 2)).toBe(false);
    expect(showsTotal({ ...split, showTotal: true }, 2)).toBe(true);
    expect(showsTotal({ ...split, type: 'line' }, 2)).toBe(false);
    expect(showsTotal({ ...split, type: 'line', showTotal: true }, 2)).toBe(true);
  });

  it('never shows it for one series or other chart types', () => {
    expect(showsTotal({ ...split, stacked: true }, 1)).toBe(false);
    expect(showsTotal({ ...split, type: 'area', stacked: true, showTotal: true }, 2)).toBe(false);
    expect(showsTotal({ ...split, type: 'pie', showTotal: true }, 2)).toBe(false);
  });
});

describe('sumSeries', () => {
  it('sums the given keys and skips non-numbers', () => {
    expect(sumSeries({ s0: 4080, s1: 2310, s2: 412, day: '2026-10-14' }, ['s0', 's1', 's2'])).toBe(6802);
    expect(sumSeries({ s0: 5, s1: null, s2: 'n/a' }, ['s0', 's1', 's2'])).toBe(5);
  });

  it('only counts the keys it is given (visible series)', () => {
    expect(sumSeries({ s0: 5, s1: 7 }, ['s1'])).toBe(7);
  });

  it('returns null when no series has a value', () => {
    expect(sumSeries({ s0: null }, ['s0'])).toBeNull();
    expect(sumSeries({ s0: 1 }, [])).toBeNull();
  });
});
