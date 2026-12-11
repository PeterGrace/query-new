import { describe, expect, it } from 'vitest';
import { formatRowsForSummary } from './summary-data';

describe('formatRowsForSummary', () => {
  it('names the columns once and sends each row as an array in column order', () => {
    const out = formatRowsForSummary(['day', 'users'], [
      { day: '2026-10-01', users: 5 },
      { day: '2026-10-02', users: null },
    ]);
    expect(out).toEqual({ text: '["day","users"]\n["2026-10-01",5]\n["2026-10-02",null]', shown: 2 });
  });

  it('stops at the character budget and reports how many rows were shown', () => {
    const rows = Array.from({ length: 2000 }, (_, i) => ({ id: i, label: `row-${i}` }));
    const out = formatRowsForSummary(['id', 'label'], rows, 1_000);
    expect(out.shown).toBeGreaterThan(0);
    expect(out.shown).toBeLessThan(2000);
    expect(out.text.length).toBeLessThan(1_100);
    expect(out.text.split('\n')).toHaveLength(out.shown + 1);
  });

  it('always shows at least one row, and falls back to row keys without columns', () => {
    const out = formatRowsForSummary([], [{ a: 'x'.repeat(50) }], 10);
    expect(out.shown).toBe(1);
    expect(out.text.startsWith('["a"]\n')).toBe(true);
  });
});
