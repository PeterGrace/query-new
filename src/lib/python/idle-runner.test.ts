import { afterEach, describe, expect, it, vi } from 'vitest';
import { idleDisposedRunner, type PythonRunResult } from './runner';

/** The paper plotting worker (~370 MB resident) is disposed when idle, not kept for the process's life. */

afterEach(() => {
  vi.useRealTimers();
});

describe('idleDisposedRunner', () => {
  it('disposes the runner once idle, never while a run is out, and boots a new one on the next call', async () => {
    vi.useFakeTimers();
    const runners: Array<{ run: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }> = [];
    let release!: () => void;
    const create = () => {
      const r = {
        run: vi.fn(() => new Promise<PythonRunResult>((resolve) => (release = () => resolve({ result: null, duration_ms: 0 } as unknown as PythonRunResult)))),
        dispose: vi.fn(async () => {}),
      };
      runners.push(r);
      return r;
    };
    const run = idleDisposedRunner(create, 60_000);

    const first = run('1', { x: 1 }, 'org-a');
    expect(runners[0].run).toHaveBeenCalledWith('1', { x: 1 }, 'org-a');
    // A long run: no idle timer while it is out.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(runners[0].dispose).not.toHaveBeenCalled();
    release();
    await first;
    await vi.advanceTimersByTimeAsync(59_000);
    expect(runners[0].dispose).not.toHaveBeenCalled();
    // Used again before the timer fires: the same runner, and the timer starts over.
    const second = run('2');
    release();
    await second;
    expect(runners).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runners[0].dispose).toHaveBeenCalledTimes(1);

    const third = run('3');
    release();
    await third;
    expect(runners).toHaveLength(2);
  });
});
