import { describe, it, expect } from 'vitest';
import { buildFixMessage, decideAfterReview, failureSignature, MAX_FIX_ROUNDS } from './certification-loop';
import type { CertificationWidgetReview } from './certification-types';

const widget = (
  widget_id: string,
  verdict: CertificationWidgetReview['verdict'],
  extra: Partial<CertificationWidgetReview> = {},
): CertificationWidgetReview => ({
  widget_id,
  title: `Widget ${widget_id}`,
  verdict,
  findings: verdict === 'pass' ? [] : [{ criterion: 'marts', message: `${widget_id} reads staging` }],
  questions: [],
  ...extra,
});

const review = (
  widgets: CertificationWidgetReview[],
  overrides: Partial<Parameters<typeof decideAfterReview>[0]> = {},
): Parameters<typeof decideAfterReview>[0] => ({
  status: widgets.every((w) => w.verdict === 'pass') ? 'passed' : 'changes_requested',
  round: 0,
  widgets,
  dashboardFindings: [],
  ...overrides,
});

describe('decideAfterReview', () => {
  it('stops on a pass', () => {
    expect(decideAfterReview(review([widget('a', 'pass')]), null)).toEqual({ kind: 'stop', reason: 'passed' });
  });

  it('stops when the review did not produce a result', () => {
    expect(decideAfterReview(review([widget('a', 'fail')], { status: 'incomplete' }), null)).toEqual({
      kind: 'stop',
      reason: 'incomplete',
    });
  });

  it('fixes failures, up to the round limit', () => {
    expect(decideAfterReview(review([widget('a', 'fail')]), null)).toEqual({ kind: 'fix' });
    expect(decideAfterReview(review([widget('a', 'fail')], { round: MAX_FIX_ROUNDS }), null)).toEqual({
      kind: 'stop',
      reason: 'max_rounds',
    });
  });

  it('hands back when only the owner can resolve what is left', () => {
    const onlyQuestions = review([widget('a', 'question', { questions: ['Which plan tiers?'] }), widget('b', 'pass')]);
    expect(decideAfterReview(onlyQuestions, null)).toEqual({ kind: 'stop', reason: 'needs_owner' });
    const onlyTitle = review([widget('a', 'pass')], {
      status: 'changes_requested',
      dashboardFindings: [{ criterion: 'title', message: 'placeholder' }],
    });
    expect(decideAfterReview(onlyTitle, null)).toEqual({ kind: 'stop', reason: 'needs_owner' });
  });

  it('stops when a fix round left the same failures', () => {
    const before = review([widget('a', 'fail'), widget('b', 'pass')]);
    const after = review([widget('a', 'fail'), widget('b', 'pass')], { round: 1 });
    expect(decideAfterReview(after, before)).toEqual({ kind: 'stop', reason: 'no_progress' });
    const moved = review([widget('a', 'pass'), widget('b', 'fail')], { round: 1 });
    expect(decideAfterReview(moved, before)).toEqual({ kind: 'fix' });
  });
});

describe('failureSignature', () => {
  it('ignores wording and order, not criteria', () => {
    const a = { widgets: [widget('a', 'fail'), widget('b', 'fail')], dashboardFindings: [] };
    const reworded = {
      widgets: [
        widget('b', 'fail', { findings: [{ criterion: 'marts', message: 'different words' }] }),
        widget('a', 'fail'),
      ],
      dashboardFindings: [],
    };
    expect(failureSignature(reworded)).toBe(failureSignature(a));
    const newCriterion = {
      widgets: [widget('a', 'fail', { findings: [{ criterion: 'scope', message: 'x' }] }), widget('b', 'fail')],
      dashboardFindings: [],
    };
    expect(failureSignature(newCriterion)).not.toBe(failureSignature(a));
  });
});

describe('buildFixMessage', () => {
  const proposal = {
    sql: 'SELECT 1',
    justification: 'cube',
    changes_numbers: true,
    fix_prompt: 'Certification fix: ...',
    optional: false,
  };

  it('routes proposals through the apply tool and leaves owner-only items alone', () => {
    const message = buildFixMessage(
      {
        widgets: [
          widget('a', 'fail', { proposal }),
          widget('b', 'fail'),
          widget('c', 'question', { questions: ['Which region?'] }),
          widget('d', 'pass', { proposal: { ...proposal, optional: true } }),
        ],
        dashboardFindings: [{ criterion: 'title', message: 'Rename it' }],
      },
      1,
    );
    expect(message).toMatch(/^Certification fix \(round 1 of 2\)/);
    expect(message).toContain('`apply_certification_proposal` (widget_id "a")');
    expect(message).toContain('changes the chart\'s numbers');
    expect(message).toMatch(/Widget b[\s\S]*no proposal/);
    expect(message).toMatch(/Leave for the owner[\s\S]*Which region\?[\s\S]*Rename it/);
    // A passing widget's optional suggestion is not part of the fix.
    expect(message).not.toContain('Widget d');
  });
});
