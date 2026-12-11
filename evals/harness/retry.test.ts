import { describe, it, expect } from 'vitest';
import { isRetryableRunError } from './retry';

describe('isRetryableRunError', () => {
  it('matches the transport errors seen in real routing runs', () => {
    // Verbatim `runs.error` values from evals/results/routing-2026-09-03T10-15-45-559Z.json,
    // where 6 of the 7 failed cases had already reached their expected primary table.
    expect(isRetryableRunError('Overloaded')).toBe(true);
    expect(isRetryableRunError('terminated')).toBe(true);
  });

  it('matches other capacity / socket failures', () => {
    expect(isRetryableRunError('529 {"type":"overloaded_error"}')).toBe(true);
    expect(isRetryableRunError('socket hang up')).toBe(true);
    expect(isRetryableRunError('read ECONNRESET')).toBe(true);
    expect(isRetryableRunError('fetch failed')).toBe(true);
    expect(isRetryableRunError('Request timed out')).toBe(true);
    expect(isRetryableRunError('503 Service Unavailable')).toBe(true);
    expect(isRetryableRunError('429 rate_limit_error')).toBe(true);
  });

  it('does not match agent-side failures, which are real results', () => {
    expect(isRetryableRunError(undefined)).toBe(false);
    expect(isRetryableRunError('')).toBe(false);
    expect(isRetryableRunError('Run exceeded maximum runtime of 1 hour')).toBe(false);
    expect(isRetryableRunError('No Snowflake connection available')).toBe(false);
    expect(isRetryableRunError('SQL compilation error: invalid identifier')).toBe(false);
    expect(isRetryableRunError('AgentAbortedError: run cancelled')).toBe(false);
    expect(isRetryableRunError('tool input validation failed')).toBe(false);
  });
});
