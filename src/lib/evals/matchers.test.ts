import { describe, expect, it } from 'vitest';
import { columnPattern, sqlPattern } from './matchers';

describe('sqlPattern', () => {
  it('passes a RegExp through', () => {
    const re = /x/i;
    expect(sqlPattern(re)).toBe(re);
  });
  it('reads "/pattern/flags", and any other string as a regex source', () => {
    expect(sqlPattern('/fct_[a-z]+/i')).toEqual(/fct_[a-z]+/i);
    expect(sqlPattern('FCT_(A|B)')).toEqual(/FCT_(A|B)/);
    expect(sqlPattern('/a/b/')).toEqual(/a\/b/);
  });
  it('drops the stateful g and y flags', () => {
    const re = sqlPattern('/x/gimy');
    expect(re.flags).toBe('im');
    expect([re.test('x'), re.test('x')]).toEqual([true, true]);
  });
  it('throws on an invalid pattern', () => {
    expect(() => sqlPattern('(')).toThrow(SyntaxError);
  });
});

describe('columnPattern', () => {
  it('passes a RegExp through and reads "/pattern/flags"', () => {
    const re = /ARR/;
    expect(columnPattern(re)).toBe(re);
    expect(columnPattern('/^(TOTAL_)?ARR$/i')).toEqual(/^(TOTAL_)?ARR$/i);
  });
  it('matches a plain name exactly, ignoring case, with regex characters literal', () => {
    const p = columnPattern(' total_arr ');
    expect(['TOTAL_ARR', 'total_arr', 'SUBSCRIPTION_TOTAL_ARR', 'TOTAL_ARR_USD'].map((c) => p.test(c))).toEqual([true, true, false, false]);
    expect(columnPattern('A.B').test('AXB')).toBe(false);
  });
});
