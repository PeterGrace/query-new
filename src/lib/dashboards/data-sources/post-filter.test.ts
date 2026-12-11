import { describe, it, expect } from 'vitest';
import type { DashboardFilterDefinition } from '@/types';
import { applyPostFilters } from './post-filter';
import type { Tabular } from './registry';

const def = (over: Partial<DashboardFilterDefinition>): DashboardFilterDefinition => ({
  id: 'f',
  label: 'F',
  type: 'select',
  param_name: 'p',
  default_value: null,
  required: false,
  ...over,
});

const table: Tabular = {
  columns: ['status', 'cost', 'created_at'],
  rows: [
    { status: 'open', cost: 10, created_at: '2026-01-01' },
    { status: 'closed', cost: 250, created_at: '2026-03-15' },
    { status: 'open', cost: 99, created_at: '2026-05-20' },
  ],
};

describe('applyPostFilters', () => {
  it('returns the input unchanged when there are no postFilters', () => {
    expect(applyPostFilters(table, undefined, [], {})).toBe(table);
    expect(applyPostFilters(table, [], [], {})).toBe(table);
  });

  it('skips a filter whose value is unset', () => {
    for (const unset of [undefined, null, '', 'ALL', []]) {
      const out = applyPostFilters(
        table,
        [{ column: 'status', param: 'p' }],
        [],
        { p: unset },
      );
      expect(out.rows).toHaveLength(3);
    }
  });

  it('applies eq by default for non-multi_select filters', () => {
    const out = applyPostFilters(
      table,
      [{ column: 'status', param: 'p' }],
      [def({ type: 'select' })],
      { p: 'open' },
    );
    expect(out.rows.map((r) => r.status)).toEqual(['open', 'open']);
  });

  it('applies "in" by default for multi_select filters', () => {
    const out = applyPostFilters(
      table,
      [{ column: 'status', param: 'p' }],
      [def({ type: 'multi_select' })],
      { p: ['open', 'closed'] },
    );
    expect(out.rows).toHaveLength(3);
  });

  it('honors an explicit op over the filter-type default', () => {
    const out = applyPostFilters(
      table,
      [{ column: 'cost', param: 'p', op: 'gte' }],
      [],
      { p: 100 },
    );
    expect(out.rows.map((r) => r.cost)).toEqual([250]);

    const lt = applyPostFilters(
      table,
      [{ column: 'cost', param: 'p', op: 'lt' }],
      [],
      { p: 100 },
    );
    expect(lt.rows.map((r) => r.cost)).toEqual([10, 99]);
  });

  it('compares numerically, not lexicographically', () => {
    // Lexicographically "99" > "100"; numerically 99 < 100.
    const out = applyPostFilters(
      table,
      [{ column: 'cost', param: 'p', op: 'lt' }],
      [],
      { p: '100' },
    );
    expect(out.rows.map((r) => r.cost)).toEqual([10, 99]);
  });

  it('compares dates when values are not numeric', () => {
    const out = applyPostFilters(
      table,
      [{ column: 'created_at', param: 'p', op: 'gte' }],
      [],
      { p: '2026-03-01' },
    );
    expect(out.rows.map((r) => r.created_at)).toEqual(['2026-03-15', '2026-05-20']);
  });

  it('matches values loosely across string/number types', () => {
    const out = applyPostFilters(
      table,
      [{ column: 'cost', param: 'p', op: 'eq' }],
      [],
      { p: '10' }, // string filter value vs numeric cell
    );
    expect(out.rows.map((r) => r.cost)).toEqual([10]);
  });

  it('resolves the column name case-insensitively', () => {
    const out = applyPostFilters(
      table,
      [{ column: 'STATUS', param: 'p' }],
      [],
      { p: 'closed' },
    );
    expect(out.rows.map((r) => r.status)).toEqual(['closed']);
  });

  it('ANDs multiple postFilters together', () => {
    const out = applyPostFilters(
      table,
      [
        { column: 'status', param: 'p1' },
        { column: 'cost', param: 'p2', op: 'lt' },
      ],
      [],
      { p1: 'open', p2: 50 },
    );
    expect(out.rows.map((r) => r.cost)).toEqual([10]);
  });

  it('"in" with a scalar filter value wraps it into a single-element set', () => {
    const out = applyPostFilters(
      table,
      [{ column: 'status', param: 'p', op: 'in' }],
      [],
      { p: 'closed' },
    );
    expect(out.rows.map((r) => r.status)).toEqual(['closed']);
  });

  it('preserves the original column list on the result', () => {
    const out = applyPostFilters(
      table,
      [{ column: 'status', param: 'p' }],
      [],
      { p: 'open' },
    );
    expect(out.columns).toEqual(table.columns);
  });
});
