import { describe, expect, it } from 'vitest';
import { dbtFileForModel, searchResultsForModel } from './github';

describe('dbt tool model views', () => {
  it('returns a dbt file whole when it fits, and caps it with a note when it does not', () => {
    expect(dbtFileForModel('select 1', 'models/a.sql')).toBe('select 1');
    const big = 'x'.repeat(45_000);
    const out = dbtFileForModel(big, 'models/big.sql');
    expect(out.startsWith('x'.repeat(40_000))).toBe(true);
    expect(out).toMatch(/TRUNCATED: models\/big\.sql is 45,000 chars.*offset: 40000/);
  });

  it('reads the rest of a long file from an offset', () => {
    const big = 'x'.repeat(40_000) + 'y'.repeat(5_000);
    const out = dbtFileForModel(big, 'models/big.sql', 40_000);
    expect(out.startsWith('y'.repeat(5_000))).toBe(true);
    expect(out).not.toContain('x');
    expect(out).not.toContain('offset:');
    expect(dbtFileForModel(big, 'models/big.sql', 50_000)).toMatch(/past the end/);
  });

  it('caps files, matches per file and fragment length, and says so', () => {
    const files = Array.from({ length: 12 }, (_, i) => ({
      path: `models/m${i}.sql`,
      text_matches: ['a', 'b', 'c', 'd', 'y'.repeat(600)],
    }));
    const out = searchResultsForModel({ total_count: 40, files });
    expect(out.total_count).toBe(40);
    expect(out.files).toHaveLength(10);
    expect(out.files[0].text_matches).toEqual(['a', 'b', 'c']);
    expect(out.note).toMatch(/10 of 40\b/);
  });

  it('adds no note when nothing was cut', () => {
    const out = searchResultsForModel({ total_count: 1, files: [{ path: 'models/a.sql', text_matches: ['select 1'] }] });
    expect(out).toEqual({ total_count: 1, files: [{ path: 'models/a.sql', text_matches: ['select 1'] }] });
  });

  it('shortens a long fragment', () => {
    const out = searchResultsForModel({ total_count: 1, files: [{ path: 'a', text_matches: ['z'.repeat(800)] }] });
    expect(out.files[0].text_matches[0]).toHaveLength(501);
    expect(out.note).toBeDefined();
  });
});
