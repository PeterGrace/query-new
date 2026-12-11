import { describe, it, expect } from 'vitest';
import type { ChartConfig } from '@/types';
import {
  granularityQueries,
  hasGranularityToggle,
  resolveChartConfig,
  resolveGranularityOption,
} from './granularity';

const granular = (over: Partial<ChartConfig> = {}): ChartConfig => ({
  type: 'bar',
  data: [],
  xAxis: 'BUCKET',
  yAxis: ['ANON_FIRST', 'SIGNED_IN_FIRST'],
  stacked: true,
  granularity: {
    active: 'week',
    options: [
      { key: 'day', label: 'Daily', query: 'select day', data: [{ BUCKET: '2026-08-03' }] },
      { key: 'week', label: 'Weekly', query: 'select week', data: [{ BUCKET: '2026-07-28' }] },
      { key: 'month', label: 'Monthly', data: [{ BUCKET: '2026-07' }] },
    ],
  },
  ...over,
});

const plain: ChartConfig = { type: 'line', data: [{ a: 1 }], xAxis: 'a', yAxis: 'b' };

describe('resolveGranularityOption', () => {
  it('honours an explicit key', () => {
    expect(resolveGranularityOption(granular(), 'day')?.key).toBe('day');
  });

  it('falls back to the configured active grain when no key is requested', () => {
    expect(resolveGranularityOption(granular())?.key).toBe('week');
  });

  it('falls back to the first grain when the requested and active keys are both unknown', () => {
    const config = granular();
    config.granularity!.active = 'nope';
    expect(resolveGranularityOption(config, 'also-nope')?.key).toBe('day');
  });

  it('returns undefined for a chart with no grains', () => {
    expect(resolveGranularityOption(plain)).toBeUndefined();
  });
});

describe('resolveChartConfig', () => {
  it('swaps in the active grain data without mutating the source config', () => {
    const config = granular();
    const out = resolveChartConfig(config, 'day');
    expect(out.data).toEqual([{ BUCKET: '2026-08-03' }]);
    expect(config.data).toEqual([]);
  });

  it('inherits the chart axes when a grain does not override them', () => {
    const out = resolveChartConfig(granular(), 'month');
    expect(out.xAxis).toBe('BUCKET');
    expect(out.yAxis).toEqual(['ANON_FIRST', 'SIGNED_IN_FIRST']);
  });

  it('lets a grain override the axes', () => {
    const config = granular();
    config.granularity!.options[0].xAxis = 'DAY';
    expect(resolveChartConfig(config, 'day').xAxis).toBe('DAY');
  });

  it('passes a non-granular chart through untouched', () => {
    expect(resolveChartConfig(plain)).toEqual(plain);
  });
});

describe('hasGranularityToggle', () => {
  it('is false for a plain chart and for a single-grain chart', () => {
    expect(hasGranularityToggle(plain)).toBe(false);
    const single = granular();
    single.granularity!.options = [single.granularity!.options[0]];
    expect(hasGranularityToggle(single)).toBe(false);
  });

  it('is true once there is more than one grain', () => {
    expect(hasGranularityToggle(granular())).toBe(true);
  });
});

describe('granularityQueries', () => {
  it('returns only grains that carry SQL', () => {
    expect(granularityQueries(granular())).toEqual([
      { key: 'day', query: 'select day' },
      { key: 'week', query: 'select week' },
    ]);
  });

  it('is empty for a non-granular chart', () => {
    expect(granularityQueries(plain)).toEqual([]);
  });
});
