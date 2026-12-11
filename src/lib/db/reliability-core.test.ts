import { describe, expect, it } from 'vitest';
import { attemptsOfKindByTime, errorKind, foldReliability, formatRate, parseReliabilityWindow, type AttemptRow } from './reliability-core';

const row = (over: Partial<AttemptRow>): AttemptRow => ({
  bucket: '2026-10-08 13:00',
  surface: 'chat',
  model: 'us.anthropic.claude-opus-5-5',
  succeeded: 0,
  failedAttempts: 0,
  failedTurns: 0,
  ...over,
});

describe('foldReliability', () => {
  const buckets = ['2026-10-08 12:00', '2026-10-08 13:00', '2026-10-08 14:00'];
  const attempts = [
    row({ bucket: '2026-10-08 13:00', succeeded: 90, failedAttempts: 10, failedTurns: 2 }),
    row({ bucket: '2026-10-08 13:00', surface: 'mcp', succeeded: 10, failedAttempts: 0 }),
    row({ bucket: '2026-10-08 14:00', model: 'us.anthropic.claude-opus-4-8', succeeded: 50, failedAttempts: 50, failedTurns: 10 }),
  ];
  const runs = [
    { bucket: '2026-10-08 13:00', surface: 'chat', completed: 8, failed: 2, cancelled: 1 },
    { bucket: '2026-10-08 14:00', surface: 'mcp', completed: 1, failed: 1, cancelled: 0 },
    { bucket: '2026-10-08 14:00', surface: 'slack', completed: 0, failed: 0, cancelled: 3 },
  ];

  it('computes totals and rates', () => {
    const s = foldReliability(buckets, attempts, runs);
    expect(s.totals).toMatchObject({ succeeded: 150, failedAttempts: 60, failedTurns: 12 });
    expect(s.totals.attemptSuccessRate).toBeCloseTo(150 / 210);
    expect(s.totals.turnFailureRate).toBeCloseTo(12 / 162);
    expect(s.runs).toEqual({ completed: 9, failed: 3, cancelled: 4, successRate: 9 / 12 });
  });

  it('keeps every bucket in order, with empty ones as zeros and null rates', () => {
    const s = foldReliability(buckets, attempts, runs);
    expect(s.byTime.map((t) => t.key)).toEqual(buckets);
    expect(s.byTime[0]).toMatchObject({ succeeded: 0, failedAttempts: 0, attemptSuccessRate: null, turnFailureRate: null });
    expect(s.byTime[1]).toMatchObject({ succeeded: 100, failedAttempts: 10 });
    expect(s.byTime[1].runs).toEqual({ completed: 8, failed: 2, cancelled: 1, successRate: 0.8 });
    expect(s.byTime[0].runs).toEqual({ completed: 0, failed: 0, cancelled: 0, successRate: null });
  });

  it('groups by model and surface, most failures first', () => {
    const s = foldReliability(buckets, attempts, runs);
    expect(s.byModel.map((m) => [m.key, m.failedAttempts])).toEqual([
      ['us.anthropic.claude-opus-4-8', 50],
      ['us.anthropic.claude-opus-5-5', 10],
    ]);
    expect(s.byModel.every((m) => m.runs === null)).toBe(true);
    // slack has runs but no calls, and still shows up
    expect(s.bySurface.map((m) => [m.key, m.succeeded, m.runs?.failed, m.runs?.cancelled])).toEqual([
      ['chat', 140, 2, 1],
      ['mcp', 10, 1, 0],
      ['slack', 0, 0, 3],
    ]);
  });

  it('returns null rates with no traffic at all', () => {
    const s = foldReliability([], [], []);
    expect(s.totals.attemptSuccessRate).toBeNull();
    expect(s.runs.successRate).toBeNull();
  });
});

describe('parseReliabilityWindow', () => {
  it('defaults to 24h for anything but 7d', () => {
    expect(parseReliabilityWindow('7d')).toBe('7d');
    expect(parseReliabilityWindow('30d')).toBe('24h');
    expect(parseReliabilityWindow(undefined)).toBe('24h');
  });
});

describe('formatRate', () => {
  it('shows one decimal, and a dash with no traffic', () => {
    expect(formatRate(0.95123)).toBe('95.1%');
    expect(formatRate(0)).toBe('0.0%');
    expect(formatRate(null)).toBe('-');
  });
});

describe('errorKind', () => {
  it.each([
    ['overloaded_error', null, 'capacity'],
    ['ServiceUnavailableException', null, 'capacity'],
    ['http_529', null, 'capacity'],
    ['ThrottlingException', null, 'quota'],
    ['rate_limit_error', null, 'quota'],
    [null, 429, 'quota'],
    ['api_error', null, 'provider'],
    ['ModelTimeoutException', null, 'provider'],
    // provider-side timeouts, not our network
    ['timeout_error', 504, 'provider'],
    ['OperationTimeoutError', null, 'provider'],
    ['http_502', null, 'provider'],
    ['invalid_request_error', null, 'request'],
    ['ValidationException', null, 'request'],
    ['connection_timeout', null, 'network'],
    ['UND_ERR_SOCKET', null, 'network'],
    ['ECONNRESET', null, 'network'],
    ['SomethingNew', null, 'other'],
    ['SomethingNew', 503, 'capacity'],
    // inherited Object properties are not error types
    ['toString', null, 'other'],
    ['constructor', 529, 'capacity'],
    [null, null, 'other'],
  ] as const)('%s / %s -> %s', (type, status, kind) => {
    expect(errorKind(type, status)).toBe(kind);
  });

  it('prefers the type label over the status', () => {
    expect(errorKind('overloaded_error', 500)).toBe('capacity');
  });
});

describe('attemptsOfKindByTime', () => {
  it('sums retried and final attempts of that kind per bucket', () => {
    const rows = [
      { date: '13:00', errorType: 'overloaded_error', statusCode: 529, retried: 5, final: 1 },
      { date: '13:00', errorType: 'http_529', statusCode: 529, retried: 1, final: 0 },
      { date: '13:00', errorType: 'ThrottlingException', statusCode: 429, retried: 4, final: 0 },
      { date: '14:00', errorType: 'overloaded_error', statusCode: 529, retried: 2, final: 0 },
      // unmapped type, classified by its status
      { date: '14:00', errorType: 'SomethingNew', statusCode: 503, retried: 1, final: 0 },
    ];
    expect(attemptsOfKindByTime(rows, 'capacity')).toEqual({ '13:00': 7, '14:00': 3 });
    expect(attemptsOfKindByTime(rows, 'quota')).toEqual({ '13:00': 4 });
  });
});
