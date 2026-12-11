import { describe, it, expect } from 'vitest';
import type { ChartConfig, KPIConfig, TableData } from '@/types';
import { buildWidgetConfig, type Tabular } from './widget-config';

const tabular = (over: Partial<Tabular>): Tabular => ({
  columns: ['model', 'cost'],
  rows: [
    { model: 'opus', cost: 100 },
    { model: 'sonnet', cost: 40 },
  ],
  ...over,
});

describe('buildWidgetConfig', () => {
  describe('chart', () => {
    it('replaces the data while preserving other chart config', () => {
      const config: ChartConfig = {
        type: 'bar',
        data: [{ model: 'old', cost: 1 }],
        xAxis: 'model',
        yAxis: 'cost',
        title: 'Spend',
      };
      const out = buildWidgetConfig('chart', config, tabular({})) as ChartConfig;
      expect(out.type).toBe('bar');
      expect(out.xAxis).toBe('model');
      expect(out.title).toBe('Spend');
      expect(out.data).toEqual([
        { model: 'opus', cost: 100 },
        { model: 'sonnet', cost: 40 },
      ]);
    });
  });

  describe('kpi', () => {
    const base: KPIConfig = { label: 'Total', value: 0 };

    it('takes the first column of the first row as the value', () => {
      const out = buildWidgetConfig('kpi', base, tabular({ columns: ['total'], rows: [{ total: 999 }] })) as KPIConfig;
      expect(out.value).toBe(999);
      expect(out.label).toBe('Total');
    });

    it('uses the second column as the comparison value when present', () => {
      const out = buildWidgetConfig('kpi', base, tabular({
        columns: ['total', 'prev'],
        rows: [{ total: 999, prev: 800 }],
      })) as KPIConfig;
      expect(out.value).toBe(999);
      expect(out.comparisonValue).toBe(800);
    });

    it('returns the config unchanged when there are no rows', () => {
      const out = buildWidgetConfig('kpi', base, tabular({ rows: [] }));
      expect(out).toBe(base);
    });
  });

  describe('table', () => {
    it('keeps the declared column subset when those columns exist in the result', () => {
      const cur: TableData = { columns: ['model'], rows: [] };
      const out = buildWidgetConfig('table', cur, tabular({})) as TableData;
      expect(out.columns).toEqual(['model']);
      expect(out.rows).toHaveLength(2);
    });

    it('falls back to all result columns when no declared column matches', () => {
      const cur: TableData = { columns: ['nonexistent'], rows: [] };
      const out = buildWidgetConfig('table', cur, tabular({})) as TableData;
      expect(out.columns).toEqual(['model', 'cost']);
    });

    it('uses all result columns when none are declared', () => {
      const cur = { rows: [] } as unknown as TableData;
      const out = buildWidgetConfig('table', cur, tabular({})) as TableData;
      expect(out.columns).toEqual(['model', 'cost']);
    });

    it('keeps the filter, search and expandable settings across a refresh', () => {
      const cur: TableData = {
        columns: ['model', 'cost'],
        rows: [],
        filterColumns: ['model'],
        searchColumn: 'model',
        expandable: { column: 'model', idColumn: 'model', endpoint: '/api/models' },
      };
      const out = buildWidgetConfig('table', cur, tabular({})) as TableData;
      expect([out.filterColumns, out.searchColumn, out.expandable]).toEqual([
        ['model'],
        'model',
        { column: 'model', idColumn: 'model', endpoint: '/api/models' },
      ]);
    });
  });

  it('returns the config unchanged for an unknown widget type', () => {
    const cfg = { foo: 'bar' } as unknown as ChartConfig;
    expect(buildWidgetConfig('document', cfg, tabular({}))).toBe(cfg);
  });
});
