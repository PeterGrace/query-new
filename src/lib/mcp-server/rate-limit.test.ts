import { describe, expect, it, vi } from 'vitest';

// The module reaches the database in admitMcpCall; verdictFor is pure, so a
// stub keeps these tests from needing a connection.
vi.mock('@/lib/db', () => ({ db: {} }));

import { enforcesConcurrency, verdictFor } from './rate-limit';

// Defaults: 20 calls/minute, 3 concurrent analyses.
describe('verdictFor', () => {
  it('admits a call inside both limits', () => {
    expect(verdictFor({ callsInWindow: 5, inFlight: 1 }).allowed).toBe(true);
  });

  it('rejects at the per-minute limit, with a retry hint', () => {
    const v = verdictFor({ callsInWindow: 20, inFlight: 0 });
    expect(v.allowed).toBe(false);
    expect(v.retryAfterSeconds).toBe(60);
    expect(v.message).toMatch(/Rate limit reached/);
  });

  it('rejects at the concurrency cap even when the window is quiet', () => {
    const v = verdictFor({ callsInWindow: 1, inFlight: 3 });
    expect(v.allowed).toBe(false);
    expect(v.message).toMatch(/already have 3 analyses running/);
  });

  // A read must not be turned away because the analyses it wants to read are
  // the ones filling the slots — that would leave the timeout path with no exit.
  it('exempts a read-only tool from the concurrency cap', () => {
    expect(verdictFor({ callsInWindow: 1, inFlight: 3, enforceConcurrency: false }).allowed).toBe(
      true,
    );
    expect(verdictFor({ callsInWindow: 1, inFlight: 99, enforceConcurrency: false }).allowed).toBe(
      true,
    );
  });

  // Polling is what the per-minute window is for, so the exemption stops there.
  it('still holds a read-only tool to the per-minute window', () => {
    const v = verdictFor({ callsInWindow: 20, inFlight: 0, enforceConcurrency: false });
    expect(v.allowed).toBe(false);
    expect(v.message).toMatch(/Rate limit reached/);
  });

  // The burst case: what makes this bind is that in-flight calls are counted
  // from reservations written before the analysis runs, not from rows written
  // minutes later when it finishes.
  it('counts a reserved-but-unfinished call against the caps', () => {
    expect(verdictFor({ callsInWindow: 20, inFlight: 0 }).allowed).toBe(false);
    expect(verdictFor({ callsInWindow: 0, inFlight: 3 }).allowed).toBe(false);
  });
});

describe('enforcesConcurrency', () => {
  it('caps the tool that starts runs', () => {
    expect(enforcesConcurrency('run_analysis')).toBe(true);
  });

  it('exempts the read-only tools', () => {
    expect(enforcesConcurrency('get_analysis_result')).toBe(false);
    expect(enforcesConcurrency('list_connections')).toBe(false);
  });

  // The reason this is an exemption list rather than a list of capped tools:
  // a tool added later and never registered here must be capped, not free.
  it('caps an unrecognised tool rather than letting it through', () => {
    expect(enforcesConcurrency('some_future_tool')).toBe(true);
  });
});
