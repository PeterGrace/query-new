import { describe, expect, it } from 'vitest';
import { deltaTone, formatDelta, formatStoryValue } from './format';

describe('formatStoryValue', () => {
  it('abbreviates large numbers and currency', () => {
    expect(formatStoryValue(7_300_000, 'currency')).toBe('$7.3M');
    expect(formatStoryValue(-2_500, 'currency')).toBe('-$2,500');
    expect(formatStoryValue(48_210)).toBe('48.2K');
    expect(formatStoryValue(1234.567)).toBe('1,234.57');
  });

  it('moves to the next unit when rounding reaches it', () => {
    expect(formatStoryValue(999_500)).toBe('1M');
    expect(formatStoryValue(999_999)).toBe('1M');
    expect(formatStoryValue(999_950_000, 'currency')).toBe('$1B');
    expect(formatStoryValue(999_400)).toBe('999K');
  });

  it('treats percent values as percent units', () => {
    expect(formatStoryValue(31.24, 'percent')).toBe('31.2%');
    expect(formatStoryValue(4.567, 'percent')).toBe('4.57%');
  });

  it('passes text and non-numeric strings through, and dashes empties', () => {
    expect(formatStoryValue('iOS')).toBe('iOS');
    expect(formatStoryValue('123', 'text')).toBe('123');
    expect(formatStoryValue(null)).toBe('—');
  });
});

describe('formatDelta', () => {
  it('signs relative, point and absolute changes', () => {
    expect(formatDelta({ value: -12.54, unit: 'percent' })).toBe('-12.5%');
    expect(formatDelta({ value: 2.1, unit: 'points' })).toBe('+2.1 pts');
    expect(formatDelta({ value: 1_200_000, unit: 'absolute' }, 'currency')).toBe('+$1.2M');
  });
});

describe('deltaTone', () => {
  it('reads direction against which way is good', () => {
    expect(deltaTone(-3)).toBe('bad');
    expect(deltaTone(-3, 'down')).toBe('good');
    expect(deltaTone(5, 'neutral')).toBe('neutral');
    expect(deltaTone(0)).toBe('neutral');
  });
});
