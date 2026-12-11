import { describe, expect, it, vi } from 'vitest';

// dashboard.ts imports the db client; nothing here touches it.
vi.mock('@/lib/db', () => ({ db: {} }));

const { addDashboardWidgetSchema, normalizeColumnarConfig, updateDashboardWidgetSchema } = await import('./dashboard');

const columnar = { columns: ['day', 'users'], rows: [['2026-10-01', 5], ['2026-10-02', 7]] };
const objects = [
  { day: '2026-10-01', users: 5 },
  { day: '2026-10-02', users: 7 },
];

describe('columnar widget data', () => {
  it('normalizes top-level data at the input schema', () => {
    const add = addDashboardWidgetSchema.parse({ dashboard_id: 'd', type: 'chart', title: 't', config: {}, data: columnar });
    expect(add.data).toEqual(objects);
    const update = updateDashboardWidgetSchema.parse({ widget_id: 'w', data: columnar });
    expect(update.data).toEqual(objects);
  });

  it('normalizes chart config data and each grain', () => {
    const config = normalizeColumnarConfig('chart', {
      xAxis: 'day',
      data: columnar,
      granularity: { active: 'day', options: [{ key: 'day', query: 'SELECT 1', data: columnar }] },
    });
    expect(config.data).toEqual(objects);
    expect((config.granularity as { options: { data: unknown }[] }).options[0].data).toEqual(objects);
  });

  it('normalizes table rows given as arrays, and leaves object rows alone', () => {
    expect(normalizeColumnarConfig('table', { columns: columnar.columns, rows: columnar.rows }).rows).toEqual(objects);
    const already = { columns: ['day', 'users'], rows: objects };
    expect(normalizeColumnarConfig('table', already)).toBe(already);
    const mixed = { columns: ['day', 'users'], rows: [['Mon', 1], { day: 'Tue', users: 2 }] };
    expect(normalizeColumnarConfig('table', mixed)).toBe(mixed);
  });

  it('leaves grains without data as they are', () => {
    const config = normalizeColumnarConfig('chart', { granularity: { active: 'day', options: [{ key: 'day', query: 'SELECT 1' }] } });
    expect((config.granularity as { options: object[] }).options[0]).not.toHaveProperty('data');
  });

  it('leaves KPI configs and configs without data untouched', () => {
    const kpi = { label: 'Users', value: 7 };
    expect(normalizeColumnarConfig('kpi', kpi)).toBe(kpi);
    expect(normalizeColumnarConfig('chart', { xAxis: 'day' })).toEqual({ xAxis: 'day' });
  });
});
