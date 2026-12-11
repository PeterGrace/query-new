import { describe, expect, it } from 'vitest';
import { byteWindow } from './sync-rate';

describe('byteWindow', () => {
  it('refuses bytes past the budget until enough leave the window', () => {
    const limit = byteWindow(60_000, 100);
    expect(limit.take('u', 60, 0)).toBe(0);
    expect(limit.take('u', 30, 10_000)).toBe(0);
    // 90 counted: 20 more don't fit until the first 60 leave, at 60 s.
    expect(limit.take('u', 20, 20_000)).toBe(40_000);
    // A refused one isn't counted: 10 still fit.
    expect(limit.take('u', 10, 20_000)).toBe(0);
    expect(limit.take('u', 20, 60_000)).toBe(0);
  });

  it('counts each key on its own, and forgets on reset', () => {
    const limit = byteWindow(60_000, 100);
    expect(limit.take('a', 100, 0)).toBe(0);
    expect(limit.take('a', 1, 0)).toBeGreaterThan(0);
    expect(limit.take('b', 100, 0)).toBe(0);
    limit.reset();
    expect(limit.take('a', 100, 0)).toBe(0);
  });

  it('says a whole window for what never fits', () => {
    expect(byteWindow(60_000, 100).take('u', 101, 0)).toBe(60_000);
  });
});
