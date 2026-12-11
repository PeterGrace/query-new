import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime } from './format-date';

const now = new Date(2026, 10, 22, 12, 0);

describe('formatDate', () => {
  it('spells the month out and drops the current year', () => {
    expect(formatDate(new Date(2026, 10, 9), now)).toBe('Nov 9');
    expect(formatDate(new Date(2026, 0, 31).toISOString(), now)).toBe('Jan 31');
  });

  it('keeps the year outside the current one', () => {
    expect(formatDate(new Date(2025, 8, 11), now)).toBe('Sep 11, 2025');
  });
});

describe('formatDateTime', () => {
  it('adds the time', () => {
    expect(formatDateTime(new Date(2026, 10, 9, 15, 4), now)).toBe('Nov 9, 3:04 PM');
    expect(formatDateTime(new Date(2025, 10, 9, 9, 30), now)).toBe('Nov 9, 2025, 9:30 AM');
  });
});
