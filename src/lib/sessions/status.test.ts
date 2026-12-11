import { describe, expect, it } from 'vitest';
import { deriveSessionStatus, summarizeError, type SessionStatusFacts } from './status';

const idle: SessionStatusFacts = {
  hasActiveRun: false,
  latestRunStatus: null,
  latestRunError: null,
  latestRunUnseen: false,
  latestMessageAsks: false,
};
const facts = (over: Partial<SessionStatusFacts>) => ({ ...idle, ...over });

describe('deriveSessionStatus', () => {
  it('is running while any run is in flight, over everything else', () => {
    expect(deriveSessionStatus(facts({ hasActiveRun: true })).status).toBe('running');
    // A queued steer behind a question, or a cancelled newer run beside a running one.
    expect(deriveSessionStatus(facts({ hasActiveRun: true, latestMessageAsks: true })).status).toBe('running');
    expect(deriveSessionStatus(facts({ hasActiveRun: true, latestRunStatus: 'cancelled' })).status).toBe('running');
    expect(deriveSessionStatus(facts({ hasActiveRun: true, latestRunStatus: 'failed', latestRunUnseen: true })).status).toBe('running');
  });

  it('is running whether or not the user has viewed it', () => {
    expect(deriveSessionStatus(facts({ hasActiveRun: true, latestRunUnseen: false })).status).toBe('running');
  });

  it('is waiting when the latest message asks, over a failure or a new result', () => {
    expect(deriveSessionStatus(facts({ latestMessageAsks: true })).status).toBe('waiting');
    expect(deriveSessionStatus(facts({ latestMessageAsks: true, latestRunStatus: 'completed', latestRunUnseen: true })).status).toBe('waiting');
    expect(deriveSessionStatus(facts({ latestMessageAsks: true, latestRunStatus: 'failed' })).status).toBe('waiting');
  });

  it('is failed when the latest run failed, seen once viewed since', () => {
    expect(deriveSessionStatus(facts({ latestRunStatus: 'failed', latestRunError: 'boom', latestRunUnseen: true }))).toEqual({
      status: 'failed',
      status_seen: false,
      error_summary: 'boom',
    });
    expect(deriveSessionStatus(facts({ latestRunStatus: 'failed', latestRunError: 'boom' }))).toEqual({
      status: 'failed',
      status_seen: true,
      error_summary: 'boom',
    });
  });

  it('names a failure that has no message', () => {
    expect(deriveSessionStatus(facts({ latestRunStatus: 'failed' })).error_summary).toBe('The run failed');
  });

  it('is unread when the latest run completed after the last view', () => {
    expect(deriveSessionStatus(facts({ latestRunStatus: 'completed', latestRunUnseen: true })).status).toBe('unread');
  });

  it('is nothing when viewed and idle, cancelled, or never run', () => {
    expect(deriveSessionStatus(facts({ latestRunStatus: 'completed' })).status).toBeNull();
    expect(deriveSessionStatus(facts({ latestRunStatus: 'cancelled', latestRunUnseen: true })).status).toBeNull();
    expect(deriveSessionStatus(idle)).toEqual({ status: null, status_seen: false, error_summary: null });
  });
});

describe('summarizeError', () => {
  it('keeps the first non-empty line, whitespace collapsed', () => {
    expect(summarizeError('\n  Snowflake   timed out \nat foo (bar.ts:1)')).toBe('Snowflake timed out');
  });

  it('caps long errors with an ellipsis', () => {
    const s = summarizeError('x'.repeat(500))!;
    expect(s).toHaveLength(120);
    expect(s.endsWith('…')).toBe(true);
  });

  it('is null for nothing', () => {
    expect(summarizeError(null)).toBeNull();
    expect(summarizeError('  \n ')).toBeNull();
  });
});
