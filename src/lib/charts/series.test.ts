import { describe, expect, it } from 'vitest';
import { isComposed, seriesDrawing, seriesProblem } from './series';
import type { ChartConfig } from '@/types';

const base: Pick<ChartConfig, 'type' | 'yAxis'> = { type: 'bar', yAxis: ['count', 'rate'] };

describe('isComposed', () => {
  it('is false without series, and for specs that only repeat the defaults', () => {
    expect(isComposed({ ...base, type: 'bar' })).toBe(false);
    expect(isComposed({ ...base, type: 'bar', series: [] })).toBe(false);
    expect(isComposed({ ...base, type: 'bar', series: [{ key: 'count', type: 'bar', axis: 'left' }] })).toBe(false);
    expect(isComposed({ ...base, type: 'line', series: [{ key: 'rate', type: 'line' }] })).toBe(false);
  });

  it('is true for another type, or a right axis, on a bar or line chart', () => {
    expect(isComposed({ ...base, type: 'bar', series: [{ key: 'rate', type: 'line' }] })).toBe(true);
    expect(isComposed({ ...base, type: 'bar', series: [{ key: 'rate', axis: 'right' }] })).toBe(true);
    expect(isComposed({ ...base, type: 'line', series: [{ key: 'count', type: 'bar' }] })).toBe(true);
    expect(isComposed({ ...base, type: 'line', series: [{ key: 'rate', axis: 'right' }] })).toBe(true);
  });

  it('is false for chart types and layouts series does not apply to', () => {
    expect(isComposed({ ...base, type: 'area', series: [{ key: 'rate', axis: 'right' }] })).toBe(false);
    expect(isComposed({ ...base, type: 'bar', horizontal: true, series: [{ key: 'rate', axis: 'right' }] })).toBe(false);
  });

  it('reads a stored null as absent', () => {
    expect(isComposed({ ...base, type: 'bar', series: null as unknown as ChartConfig['series'] })).toBe(false);
    // Paper payloads allow null fields (storedChartSeriesSpecSchema).
    const nullType = [{ key: 'count', type: null, axis: null }] as unknown as ChartConfig['series'];
    expect(isComposed({ ...base, type: 'bar', series: nullType })).toBe(false);
    expect(isComposed({ ...base, type: 'line', series: nullType })).toBe(false);
  });
});

describe('stored series lists the renderer ignores', () => {
  const stored = (series: unknown) => series as ChartConfig['series'];

  it('skips null and keyless entries instead of crashing', () => {
    const series = stored([null, 'rate', { axis: 'right' }, { key: 1, axis: 'right' }]);
    expect(isComposed({ ...base, series })).toBe(false);
    expect(seriesDrawing({ ...base, series }, 'rate')).toEqual({ type: 'bar', axis: 'left' });
    expect(isComposed({ ...base, series: stored([null, { key: 'rate', axis: 'right' }]) })).toBe(true);
  });

  it('skips an entry whose type or axis is outside its enum', () => {
    for (const bad of [{ key: 'rate', axis: 'bogus' }, { key: 'rate', type: 'area', axis: 'right' }, { key: 'rate', type: 'line', axis: 7 }]) {
      const series = stored([bad]);
      expect(isComposed({ ...base, series })).toBe(false);
      expect(seriesDrawing({ ...base, series }, 'rate')).toEqual({ type: 'bar', axis: 'left' });
    }
    // A valid entry beside it still applies.
    const mixed = stored([{ key: 'count', axis: 'bogus' }, { key: 'rate', type: 'line', axis: 'right' }]);
    expect(seriesDrawing({ ...base, series: mixed }, 'count')).toEqual({ type: 'bar', axis: 'left' });
    expect(seriesDrawing({ ...base, series: mixed }, 'rate')).toEqual({ type: 'line', axis: 'right' });
  });

  it('skips an entry whose key is no longer a yAxis column', () => {
    const series = stored([{ key: 'gone', type: 'line', axis: 'right' }]);
    expect(isComposed({ ...base, series })).toBe(false);
    expect(isComposed({ ...base, yAxis: ['count', 'gone'], series })).toBe(true);
    expect(seriesDrawing({ ...base, yAxis: 'count', series: stored([{ key: 'count', axis: 'right' }]) }, 'count')).toEqual({ type: 'bar', axis: 'right' });
  });

  it('still reports them as problems', () => {
    expect(seriesProblem({ ...base, series: stored([null]) })).toBe('each series entry needs a string key.');
    expect(seriesProblem({ ...base, series: stored([{ key: 'gone' }]) })).toContain('"gone" is not one of the y_axis columns');
    expect(seriesProblem({ ...base, series: stored([{ key: 'gone' }]) }, 'yAxis')).toContain('"gone" is not one of the yAxis columns (count, rate)');
  });
});

describe('seriesDrawing', () => {
  it("defaults to the chart's type on the left axis", () => {
    expect(seriesDrawing({ ...base, type: 'bar' }, 'count')).toEqual({ type: 'bar', axis: 'left' });
    expect(seriesDrawing({ ...base, type: 'line', series: [{ key: 'other' }] }, 'count')).toEqual({ type: 'line', axis: 'left' });
  });

  it('applies the series own type and axis', () => {
    expect(seriesDrawing({ ...base, type: 'bar', series: [{ key: 'rate', type: 'line', axis: 'right' }] }, 'rate')).toEqual({ type: 'line', axis: 'right' });
  });
});

describe('seriesProblem', () => {
  it('is null without series and for a valid combo', () => {
    expect(seriesProblem(base)).toBeNull();
    expect(seriesProblem({ ...base, series: [{ key: 'rate', type: 'line', axis: 'right' }] })).toBeNull();
  });

  it('accepts a single y_axis string', () => {
    expect(seriesProblem({ type: 'line', yAxis: 'rate', series: [{ key: 'rate', type: 'bar' }] })).toBeNull();
  });

  it('refuses a list that puts every y series on the right axis', () => {
    expect(seriesProblem({ type: 'bar', yAxis: 'orders', series: [{ key: 'orders', axis: 'right' }] })).toBe('at least one series must stay on the left axis.');
    expect(seriesProblem({ ...base, series: [{ key: 'count', axis: 'right' }, { key: 'rate', type: 'line', axis: 'right' }] })).toBe('at least one series must stay on the left axis.');
    // An unlisted series stays on the left.
    expect(seriesProblem({ ...base, series: [{ key: 'rate', axis: 'right' }] })).toBeNull();
  });

  it('refuses a key that is not a y_axis column, and a key listed twice', () => {
    expect(seriesProblem({ ...base, series: [{ key: 'nope' }] })).toContain('"nope" is not one of the y_axis columns (count, rate)');
    expect(seriesProblem({ ...base, series: [{ key: 'rate' }, { key: 'rate', axis: 'right' }] })).toContain('"rate" is listed twice');
  });

  it('refuses what the tool schema refuses: a type or axis outside its enum, null, a non-object entry, a non-list', () => {
    expect(seriesProblem({ ...base, series: [{ key: 'rate', type: 'area' }] as never })).toBe('series "rate" type must be "bar" or "line", not "area".');
    expect(seriesProblem({ ...base, series: [{ key: 'rate', axis: 'top' }] as never })).toBe('series "rate" axis must be "left" or "right", not "top".');
    expect(seriesProblem({ ...base, series: [{ key: 'rate', type: null }] as never })).toContain('not null');
    expect(seriesProblem({ ...base, series: ['rate'] as never })).toBe('each series entry needs a string key.');
    expect(seriesProblem({ ...base, series: 'rate' as never })).toContain('must be a list');
  });

  it('refuses chart types other than bar and line, and horizontal bars', () => {
    expect(seriesProblem({ ...base, type: 'pie', series: [{ key: 'rate' }] })).toContain('bar and line charts only, not pie');
    expect(seriesProblem({ ...base, horizontal: true, series: [{ key: 'rate' }] })).toContain('horizontal');
  });
});
