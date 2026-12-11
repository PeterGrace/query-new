import { describe, expect, it } from 'vitest';
import { CHART_COLORS, CHART_COLORS_DARK, CHART_COLORS_LIGHT } from '@/lib/charts/config';
import type { ChartConfig } from '@/types';
import { sankeyColors } from './SankeyChart';

const base: ChartConfig = {
  type: 'sankey',
  xAxis: 'from',
  yAxis: 'users',
  sankey: { sourceKey: 'from', targetKey: 'to', valueKey: 'users' },
  data: [{ from: 'a', to: 'b', users: 3 }],
};

const org = ['#111111', '#222222', '#333333'];

describe('sankeyColors', () => {
  it('keeps the built-in palette and stored colours without an org palette', () => {
    expect(sankeyColors(base, [], false)).toEqual(CHART_COLORS_LIGHT);
    expect(sankeyColors(base, [], true)).toEqual(CHART_COLORS_DARK);
    expect(sankeyColors({ ...base, colors: [...CHART_COLORS] }, [], true)).toEqual(CHART_COLORS);
  });

  it("maps the stored default colours of agent-created charts to the org's palette slots", () => {
    // generate_chart and the dashboard tools store CHART_COLORS on every chart.
    expect(sankeyColors({ ...base, colors: [...CHART_COLORS] }, org, false)).toEqual([...org, ...org]);
    expect(sankeyColors({ ...base, colors: [CHART_COLORS_LIGHT[1].toUpperCase(), CHART_COLORS_LIGHT[3]] }, org, true)).toEqual([
      '#222222',
      '#111111',
    ]);
    expect(sankeyColors(base, org, false)).toEqual(org);
  });

  it('keeps a deliberate colour override', () => {
    expect(sankeyColors({ ...base, colors: ['#ff0000', CHART_COLORS_LIGHT[0]] }, org, false)).toEqual(['#ff0000', '#111111']);
  });
});
