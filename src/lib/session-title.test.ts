import { describe, expect, it } from 'vitest';
import { deriveSessionTitle } from './session-title';

describe('deriveSessionTitle', () => {
  it('uses the first non-empty line, collapsed', () => {
    expect(deriveSessionTitle('\n  What drove   ARR down?\nmore context')).toBe('What drove ARR down?');
  });
  it('cuts long text at a word boundary with an ellipsis', () => {
    const t = deriveSessionTitle('Which marketing campaigns brought in the most paying customers last quarter, by channel and region?')!;
    expect(t.length).toBeLessThanOrEqual(61);
    expect(t.endsWith('…')).toBe(true);
    expect(t).not.toMatch(/\s…$/);
  });
  it('returns null for blank input', () => {
    expect(deriveSessionTitle('   \n ')).toBeNull();
  });
});
