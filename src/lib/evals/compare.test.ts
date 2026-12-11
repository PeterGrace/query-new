import { describe, expect, it } from 'vitest';
import { compareCase, compareRuns, countChanges, type ComparableResult } from './compare';

const r = (caseId: string, status: ComparableResult['status'], score: number | null = null): ComparableResult => ({ caseId, status, score });

describe('compareCase', () => {
  it('reads errored as failing, both ways', () => {
    expect(compareCase(r('a', 'failed', 0.2), r('a', 'passed', 0.9))).toMatchObject({ change: 'newly_failing', previousStatus: 'passed' });
    expect(compareCase(r('a', 'errored'), r('a', 'passed', 0.9))).toEqual({ change: 'newly_failing', previousStatus: 'passed', scoreDelta: null });
    expect(compareCase(r('a', 'passed', 0.8), r('a', 'errored')).change).toBe('newly_passing');
    expect(compareCase(r('a', 'failed', 0.5), r('a', 'errored')).change).toBe('still_failing');
    expect(compareCase(r('a', 'passed', 1), r('a', 'passed', 0.75))).toEqual({ change: 'still_passing', previousStatus: 'passed', scoreDelta: 0.25 });
  });

  it("doesn't compare a case not graded, cancelled or unfinished on either side, but still gives the score delta when both have one", () => {
    expect(compareCase(r('a', 'not_graded'), r('a', 'passed', 1)).change).toBe('not_compared');
    expect(compareCase(r('a', 'passed', 1), r('a', 'cancelled')).change).toBe('not_compared');
    expect(compareCase(r('a', 'running'), r('a', 'failed', 0.1)).change).toBe('not_compared');
  });

  it('marks a case with no earlier result as new', () => {
    expect(compareCase(r('a', 'failed', 0), undefined)).toEqual({ change: 'new', previousStatus: null, scoreDelta: null });
  });
});

describe('compareRuns', () => {
  it('pairs cases by id, whatever their order, and counts the changes', () => {
    const result = compareRuns(
      [r('a', 'failed', 0.1), r('b', 'passed', 0.9), r('c', 'failed', 0.3), r('d', 'passed', 1)],
      [r('c', 'failed', 0.4), r('b', 'failed', 0.2), r('a', 'passed', 0.8)],
    );
    expect([...result].map(([id, c]) => [id, c.change])).toEqual([
      ['a', 'newly_failing'],
      ['b', 'newly_passing'],
      ['c', 'still_failing'],
      ['d', 'new'],
    ]);
    expect(result.get('c')!.scoreDelta).toBeCloseTo(-0.1);
    expect(countChanges(result.values())).toEqual({ newly_failing: 1, newly_passing: 1, still_failing: 1, still_passing: 0, new: 1, not_compared: 0 });
  });
});
