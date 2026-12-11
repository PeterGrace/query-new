import { describe, it, expect } from 'vitest';
import { rowsInputSchema, toColumnar, toRowObjects } from './tabular';

describe('tabular helpers', () => {
  const objects = [
    { month: 'Jan', revenue: 100, note: null },
    { month: 'Feb', revenue: 120, note: 'promo' },
  ];

  it('round-trips row objects through the columnar shape without loss', () => {
    const columnar = toColumnar(['month', 'revenue', 'note'], objects);
    expect(columnar).toEqual({
      columns: ['month', 'revenue', 'note'],
      rows: [
        ['Jan', 100, null],
        ['Feb', 120, 'promo'],
      ],
    });
    expect(toRowObjects(columnar)).toEqual(objects);
  });

  it('passes row objects and anything else through unchanged', () => {
    expect(toRowObjects(objects)).toBe(objects);
    expect(toRowObjects(undefined)).toBeUndefined();
    expect(toRowObjects({ columns: ['a'] })).toEqual({ columns: ['a'] });
  });

  it('accepts both shapes as tool input', () => {
    expect(rowsInputSchema.safeParse(objects).success).toBe(true);
    expect(rowsInputSchema.safeParse({ columns: ['a'], rows: [[1]] }).success).toBe(true);
    expect(rowsInputSchema.safeParse('not rows').success).toBe(false);
  });

  it('bounds the columnar shape', () => {
    expect(rowsInputSchema.safeParse({ columns: ['a'], rows: [[1, 2]] }).success).toBe(false);
    expect(rowsInputSchema.safeParse({ columns: Array(501).fill('c'), rows: [] }).success).toBe(false);
    expect(rowsInputSchema.safeParse({ columns: ['a'], rows: Array(10_001).fill([]) }).success).toBe(false);
  });
});
