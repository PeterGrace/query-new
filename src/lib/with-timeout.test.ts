import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTimeout } from './with-timeout';

describe('withTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves with the value when the promise settles in time', async () => {
    await expect(withTimeout(Promise.resolve('done'), 1_000)).resolves.toBe('done');
  });

  it('passes the rejection through when the promise fails in time', async () => {
    await expect(withTimeout(Promise.reject(new Error('boom')), 1_000)).rejects.toThrow('boom');
  });

  it('rejects once the time passes without the promise settling', async () => {
    const pending = withTimeout(new Promise(() => {}), 1_000);
    const outcome = expect(pending).rejects.toThrow('timed out after 1000ms');

    await vi.advanceTimersByTimeAsync(1_000);

    await outcome;
  });

  it('leaves no timer behind once the promise settles', async () => {
    await withTimeout(Promise.resolve('done'), 1_000);

    expect(vi.getTimerCount()).toBe(0);
  });
});
