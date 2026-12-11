import { describe, it, expect } from 'vitest';
import { RANGE_PRESETS, RANGE_END_PARAM, RANGE_PRESET_KEY, RANGE_START_PARAM, bindRange, readRange, resolvePreset, writeRange, titleTimeframe, widgetTimeRange } from './time-range';

// Fixed "now" so the relative presets are deterministic.
const NOW = new Date('2026-08-04T05:55:00Z');

describe('RANGE_PRESETS', () => {
  it('lists the picker options in order', () => {
    expect(RANGE_PRESETS.map((p) => p.label)).toEqual([
      'Last day',
      'Last week',
      'Last 2 weeks',
      'Last month',
      'Last quarter',
      'Last 6 months',
      'Last year',
    ]);
  });
});

describe('resolvePreset', () => {
  it('ends yesterday, since today is always a partial day', () => {
    expect(resolvePreset('7d', NOW).end).toBe('2026-08-03');
  });

  it('spans exactly the preset length inclusive', () => {
    expect(resolvePreset('7d', NOW)).toEqual({
      preset: '7d',
      start: '2026-07-28',
      end: '2026-08-03',
    });
    expect(resolvePreset('1d', NOW).start).toBe('2026-08-03');
    expect(resolvePreset('14d', NOW).start).toBe('2026-07-21');
  });

  it('steps month-based presets back by calendar months', () => {
    expect(resolvePreset('1m', NOW).start).toBe('2026-07-04');
    expect(resolvePreset('3m', NOW).start).toBe('2026-05-04');
    expect(resolvePreset('6m', NOW).start).toBe('2026-02-04');
    expect(resolvePreset('1y', NOW).start).toBe('2025-08-04');
  });

  it('clamps to the end of shorter months', () => {
    // End is Mar 31; a month back is Feb 28, so the window starts Mar 1.
    expect(resolvePreset('1m', new Date('2026-04-01T00:00:00Z')).start).toBe('2026-03-01');
  });

  it('maps legacy week-aligned keys onto the new presets', () => {
    expect(resolvePreset('28d', NOW).preset).toBe('1m');
    expect(resolvePreset('364d', NOW).preset).toBe('1y');
  });

  it('falls back to the default preset when given an unknown key', () => {
    expect(resolvePreset('nonsense', NOW).preset).toBe('1m');
  });
});

describe('readRange', () => {
  it('prefers explicit stored bounds', () => {
    const values = {
      [RANGE_PRESET_KEY]: 'custom',
      [RANGE_START_PARAM]: '2026-01-01',
      [RANGE_END_PARAM]: '2026-02-01',
    };
    expect(readRange(values, NOW)).toEqual({
      preset: 'custom',
      start: '2026-01-01',
      end: '2026-02-01',
    });
  });

  it('resolves a stored preset when bounds are absent', () => {
    expect(readRange({ [RANGE_PRESET_KEY]: '7d' }, NOW).start).toBe('2026-07-28');
  });

  it('defaults when nothing is stored', () => {
    expect(readRange(undefined, NOW).preset).toBe('1m');
    expect(readRange({}, NOW).preset).toBe('1m');
  });
});

describe('writeRange', () => {
  it('preserves unrelated filter values', () => {
    const out = writeRange({ region: ['us'] }, resolvePreset('7d', NOW));
    expect(out.region).toEqual(['us']);
    expect(out[RANGE_START_PARAM]).toBe('2026-07-28');
    expect(out[RANGE_PRESET_KEY]).toBe('7d');
  });
});

describe('bindRange', () => {
  const params = { range_start: 'range_start', range_end: 'range_end' };

  it('binds stored bounds and keeps other filters', () => {
    const values = { region: 'US', [RANGE_START_PARAM]: '2026-07-07', [RANGE_END_PARAM]: '2026-08-03' };
    expect(bindRange(values, undefined, NOW)).toEqual({ values, params });
  });

  it('resolves the default preset when no range was ever stored, so placeholders never ship unbound', () => {
    const out = bindRange({}, undefined, NOW);
    expect(out.params).toEqual(params);
    expect(out.values[RANGE_START_PARAM]).toBe('2026-07-04');
    expect(out.values[RANGE_END_PARAM]).toBe('2026-08-03');
    expect(bindRange(undefined, undefined, NOW).values[RANGE_START_PARAM]).toBe('2026-07-04');
  });

  it('resolves a stored preset without bounds', () => {
    expect(bindRange({ [RANGE_PRESET_KEY]: '7d' }, undefined, NOW).values[RANGE_START_PARAM]).toBe('2026-07-28');
  });

  it("lets a widget's pinned window win over the dashboard's", () => {
    const values = { [RANGE_START_PARAM]: '2026-07-07', [RANGE_END_PARAM]: '2026-08-03' };
    const out = bindRange(values, { preset: 'custom', start: '2026-01-01', end: '2026-01-31' }, NOW);
    expect(out.values[RANGE_START_PARAM]).toBe('2026-01-01');
    expect(out.values[RANGE_END_PARAM]).toBe('2026-01-31');
  });
});

describe('widgetTimeRange', () => {
  const pinned = { preset: 'custom', start: '2025-01-01', end: '2025-12-31' };

  it("returns a chart's pinned config.timeRange", () => {
    expect(widgetTimeRange({ type: 'chart', config: { type: 'bar', timeRange: pinned } })).toEqual(pinned);
  });

  it('returns undefined for a chart without a pinned window', () => {
    expect(widgetTimeRange({ type: 'chart', config: { type: 'bar' } })).toBeUndefined();
  });

  it('ignores a timeRange on a non-chart widget', () => {
    expect(widgetTimeRange({ type: 'table', config: { timeRange: pinned } })).toBeUndefined();
  });
});

describe('titleTimeframe', () => {
  it('detects a timeframe the title names', () => {
    for (const [title, hit] of [
      ['Current ARR', 'Current'],
      ['Signups — last 7 days', 'last 7 days'],
      ['MRR, past 12 months', 'past 12 months'],
      ['Revenue FY2025', 'FY2025'],
      ['Bookings in 2025', '2025'],
      ['Churn Q3', 'Q3'],
      ['Revenue YTD', 'YTD'],
      ['Tokens this month', 'this month'],
      ['Active users (30d)', '30d'],
      ['All-time customers', 'All-time'],
      ['September signups', 'September'],
      ['Revenue retention by channel (cohorts with 12 full months)', 'cohorts with 12 full months'],
      ['Retention curve — cohort with 6 complete months', 'cohort with 6 complete months'],
    ] as const) {
      expect(titleTimeframe(title), title).toBe(hit);
    }
  });

  it('treats grains and plain metric titles as window-neutral', () => {
    for (const title of ['Daily MRR movement', 'Weekly active users', 'Monthly revenue by plan', 'Top 10 customers by spend', 'Signups by channel', null, '']) {
      expect(titleTimeframe(title), String(title)).toBeNull();
    }
  });
});
