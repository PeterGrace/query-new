import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecordInferenceErrorParams } from '@/lib/db/usage-recorder';

const record = vi.hoisted(() => vi.fn<(row: RecordInferenceErrorParams) => Promise<void>>());
vi.mock('@/lib/db/usage-recorder', () => ({ recordInferenceError: record }));

// The insert queue is module state, so each test gets a fresh module: a failing
// test can't leave slots held for the next one.
let inferenceErrorHooks: typeof import('./inference-error-hooks').inferenceErrorHooks;

const base = { runId: 'r1', model: 'us.anthropic.claude-opus-5-5' };
const retry = (turnId: string, attempt: number, err: unknown) => ({
  turnId,
  attempt,
  nextAttempt: attempt + 1,
  maxAttempts: 6,
  delayMs: 10,
  err,
});
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const rows = () => record.mock.calls.map((c) => c[0]);

/** Recorder whose inserts stay open until released; tracks how many run at once. */
function holdInserts() {
  const pending: Array<() => void> = [];
  let active = 0;
  let peak = 0;
  record.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        active += 1;
        peak = Math.max(peak, active);
        pending.push(() => {
          active -= 1;
          resolve();
        });
      }),
  );
  const drain = async () => {
    while (pending.length) {
      pending.shift()!();
      await flush();
    }
  };
  return { drain, peak: () => peak };
}

beforeEach(async () => {
  vi.resetModules();
  record.mockReset();
  record.mockImplementation(async () => {});
  ({ inferenceErrorHooks } = await import('./inference-error-hooks'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('inferenceErrorHooks', () => {
  it('records each main retry, then the final error with the last attempt number', async () => {
    const hooks = inferenceErrorHooks(base);
    const err = new Error('Overloaded');
    await hooks['stream:retry'](retry('t1', 1, err));
    await hooks['stream:retry'](retry('t1', 2, err));
    await hooks['stream:error']({ turnId: 't1', err });
    expect(rows().map((r) => [r.source, r.attempt, r.final, r.meta.message])).toEqual([
      ['main', 1, false, 'Overloaded'],
      ['main', 2, false, 'Overloaded'],
      ['main', 3, true, 'Overloaded'],
    ]);
    expect(rows()[0]).toMatchObject(base);
    expect(rows()[0].createdAt).toBeInstanceOf(Date);
  });

  it('records a final error with attempt 1 when no retry happened', async () => {
    const hooks = inferenceErrorHooks(base);
    await hooks['stream:error']({ turnId: 't9', err: new Error('400') });
    expect(rows()[0]).toMatchObject({ source: 'main', attempt: 1, final: true });
  });

  it('numbers a recovered context overflow by stream attempt, ignoring its recovery-pass field', async () => {
    const hooks = inferenceErrorHooks(base);
    const err = new Error('prompt is too long');
    await hooks['stream:retry'](retry('t2', 1, err));
    await hooks['stream:retry'](retry('t2', 2, err));
    // zidane passes the recovery-pass number (1) here, while this is stream attempt 3
    await hooks['context:overflow']({ turnId: 't2', attempt: 1, err });
    await hooks['stream:error']({ turnId: 't2', err });
    expect(rows().map((r) => [r.attempt, r.final])).toEqual([
      [1, false],
      [2, false],
      [3, false],
      [4, true],
    ]);
  });

  it('tracks sub-agent attempts per child, separately from the main turn', async () => {
    const hooks = inferenceErrorHooks(base);
    const err = new Error('Overloaded');
    await hooks['child:stream:retry']({ ...retry('t1', 1, err), childId: 'c1', depth: 1 });
    await hooks['child:stream:error']({ turnId: 't1', childId: 'c1', depth: 1, err });
    await hooks['stream:error']({ turnId: 't1', err });
    expect(rows().map((r) => [r.source, r.attempt, r.final])).toEqual([
      ['subagent', 1, false],
      ['subagent', 2, true],
      ['main', 1, true],
    ]);
  });

  it('queues a burst instead of dropping it, never running more than 3 inserts at once', async () => {
    const held = holdInserts();
    const hooks = inferenceErrorHooks(base);
    const writes = [1, 2, 3, 4, 5].map((i) => hooks['stream:retry'](retry(`b${i}`, 1, new Error('x'))));
    await flush();
    expect(record).toHaveBeenCalledTimes(3);
    await held.drain();
    await Promise.all(writes);
    expect(record).toHaveBeenCalledTimes(5);
    expect(held.peak()).toBe(3);
  });

  it('serves queued final rows before queued retry rows, and still bounds them to 3 in flight', async () => {
    const held = holdInserts();
    const hooks = inferenceErrorHooks(base);
    const writes = [1, 2, 3, 4, 5].map((i) => hooks['stream:retry'](retry(`r${i}`, 1, new Error('x'))));
    writes.push(hooks['stream:error']({ turnId: 'final', err: new Error('x') }));
    await flush();
    expect(record).toHaveBeenCalledTimes(3);
    await held.drain();
    await Promise.all(writes);
    // first three retries, then the final ahead of the two queued retries
    expect(rows().map((r) => r.final)).toEqual([false, false, false, true, false, false]);
    expect(held.peak()).toBe(3);
  });

  it('when the retry queue is full, drops retry rows but still queues final rows', async () => {
    const held = holdInserts();
    const hooks = inferenceErrorHooks(base);
    const writes: Array<unknown> = [];
    for (let i = 0; i < 3 + 200; i += 1) writes.push(hooks['stream:retry'](retry(`q${i}`, 1, new Error('x'))));
    writes.push(hooks['stream:retry'](retry('dropped', 1, new Error('x'))));
    writes.push(hooks['stream:error']({ turnId: 'kept', err: new Error('x') }));
    await flush();
    expect(record).toHaveBeenCalledTimes(3);
    await held.drain();
    await Promise.all(writes);
    expect(rows().filter((r) => !r.final)).toHaveLength(203);
    expect(rows().filter((r) => r.final)).toHaveLength(1);
  });

  it('a rejecting recorder never fails the hook or leaks a slot', async () => {
    const hooks = inferenceErrorHooks(base);
    record.mockRejectedValue(new Error('boom'));
    for (let i = 1; i <= 4; i += 1) {
      await expect(hooks['stream:retry'](retry(`x${i}`, 1, new Error('x')))).resolves.toBeUndefined();
    }
    record.mockReset();
    record.mockImplementation(async () => {});
    await hooks['stream:error']({ turnId: 'after', err: new Error('x') });
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('an error object that breaks extraction still resolves the hook and records a bare row', async () => {
    const hooks = inferenceErrorHooks(base);
    const nasty = Object.defineProperty(new Error('x'), 'headers', {
      get() {
        throw new Error('boom getter');
      },
    });
    await expect(hooks['stream:retry'](retry('n1', 1, nasty))).resolves.toBeUndefined();
    await expect(hooks['stream:error']({ turnId: 'n1', err: Object.assign(new Error('y'), { name: 42 }) })).resolves.toBeUndefined();
    expect(rows().map((r) => [r.final, r.meta.message])).toEqual([
      [false, 'Unknown error'],
      [true, 'y'],
    ]);
  });

  it('never blocks zidane longer than 2s when the recorder hangs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    record.mockImplementation(() => new Promise<void>(() => {}));
    const hooks = inferenceErrorHooks(base);
    let settled = false;
    const pending = Promise.resolve(hooks['stream:retry'](retry('t3', 1, new Error('x')))).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(settled).toBe(true);
  });
});

// run.ts isn't imported here (it loads the whole zidane runtime, which unit
// tests stay clear of), so guard its wiring by reading the source.
describe('run.ts wiring', () => {
  it('spreads inferenceErrorHooks into agent.run hooks and has no inline key that would override it', async () => {
    const { readFile } = await import('node:fs/promises');
    const source = await readFile(new URL('./run.ts', import.meta.url), 'utf8');
    // on a live (uncommented) line
    expect(source).toMatch(/^\s*\.\.\.inferenceErrorHooks\(\{ runId: ctx\.runId, model: MODEL \}\),\s*$/m);
    for (const name of ['stream:retry', 'stream:error', 'context:overflow', 'child:stream:retry', 'child:stream:error']) {
      expect(source).not.toMatch(new RegExp(`['"]${name}['"]\\s*:`));
    }
  });
});
