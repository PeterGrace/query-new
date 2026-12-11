import { describe, expect, it } from 'vitest';
import { labelUsageSummary } from './usage';

describe('labelUsageSummary', () => {
  it('leaves out the kinds a label is not on', () => {
    expect(labelUsageSummary({ session_count: 3, dashboard_count: 1, paper_count: 0 })).toBe('3 conversations · 1 dashboard');
    expect(labelUsageSummary({ session_count: 0, dashboard_count: 0, paper_count: 1 })).toBe('1 paper');
  });

  it('pluralizes each count on its own', () => {
    expect(labelUsageSummary({ session_count: 1, dashboard_count: 2, paper_count: 1 })).toBe('1 conversation · 2 dashboards · 1 paper');
  });

  it('shows a dash for an unused label', () => {
    expect(labelUsageSummary({ session_count: 0, dashboard_count: 0, paper_count: 0 })).toBe('—');
  });
});
