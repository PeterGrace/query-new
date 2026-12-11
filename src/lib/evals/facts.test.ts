import { describe, expect, it } from 'vitest';
import { gradeFacts } from './facts';

describe('gradeFacts', () => {
  it('matches strings as case-insensitive substrings and RegExps as patterns', () => {
    expect(gradeFacts('ARR is $24.40M as of Nov 5.', ['arr is', /\$24\.4\d?M/, 'churn'])).toEqual([
      { name: 'contains "arr is"', passed: true, detail: undefined },
      { name: 'contains /\\$24\\.4\\d?M/', passed: true, detail: undefined },
      { name: 'contains "churn"', passed: false, detail: 'not found in answer' },
    ]);
  });
  it('reads a "/…/" string as text, not a pattern', () => {
    expect(gradeFacts('a/b/', ['/b/'])[0].passed).toBe(true);
    expect(gradeFacts('b', ['/b/'])[0].passed).toBe(false);
  });
});
