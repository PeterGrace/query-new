import { beforeEach, describe, expect, it } from 'vitest';

import { resetAuthFailureThrottle, shouldRecordAuthFailure } from './auth-failure-throttle';

// Defaults: a 5-minute window, 5 rows per address.
const WINDOW_MS = 300_000;
const T0 = 1_700_000_000_000;

const hash = (n: number) => `hash-${n}`;

beforeEach(() => {
  resetAuthFailureThrottle();
});

describe('shouldRecordAuthFailure', () => {
  it('records the first failure from an address', () => {
    expect(shouldRecordAuthFailure('1.2.3.4', hash(1), T0)).toBe(true);
  });

  // A client looping on a stale token is one fact, and it is already recorded.
  it('charges the same credential only once per window', () => {
    expect(shouldRecordAuthFailure('1.2.3.4', hash(1), T0)).toBe(true);
    expect(shouldRecordAuthFailure('1.2.3.4', hash(1), T0 + 1)).toBe(false);
    expect(shouldRecordAuthFailure('1.2.3.4', hash(1), T0 + 60_000)).toBe(false);
  });

  // The attack the throttle exists for: /mcp takes no cookie and has no edge
  // rate limit, so without a cap this is an unauthenticated INSERT primitive.
  it('caps rows per address even when every probe uses a fresh token', () => {
    const admitted = Array.from({ length: 100 }, (_, i) =>
      shouldRecordAuthFailure('1.2.3.4', hash(i), T0),
    ).filter(Boolean).length;

    expect(admitted).toBe(5);
  });

  it('gives each address its own budget', () => {
    for (let i = 0; i < 5; i++) shouldRecordAuthFailure('1.2.3.4', hash(i), T0);

    expect(shouldRecordAuthFailure('1.2.3.4', hash(99), T0)).toBe(false);
    expect(shouldRecordAuthFailure('5.6.7.8', hash(99), T0)).toBe(true);
  });

  it('starts a fresh budget once the window rolls over', () => {
    for (let i = 0; i < 5; i++) shouldRecordAuthFailure('1.2.3.4', hash(i), T0);
    expect(shouldRecordAuthFailure('1.2.3.4', hash(99), T0)).toBe(false);

    expect(shouldRecordAuthFailure('1.2.3.4', hash(99), T0 + WINDOW_MS)).toBe(true);
  });

  // Unattributable callers share one bucket rather than getting a fresh budget
  // each — otherwise dropping the header would be the way around the cap.
  it('pools requests with no client address into a single budget', () => {
    const admitted = Array.from({ length: 50 }, (_, i) =>
      shouldRecordAuthFailure(null, hash(i), T0),
    ).filter(Boolean).length;

    expect(admitted).toBe(5);
  });

  // Detection still has to work: the cap bounds volume, not visibility.
  it('always lets a new address through, so probing stays visible', () => {
    for (let i = 0; i < 200; i++) shouldRecordAuthFailure(`10.0.0.${i}`, hash(i), T0);

    expect(shouldRecordAuthFailure('10.0.1.1', hash(1), T0)).toBe(true);
  });
});
