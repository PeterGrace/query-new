import { describe, expect, it } from 'vitest';
import { keyedQueue } from './paper-queue';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('keyedQueue', () => {
  it('runs one task per key at a time, in call order, and other keys alongside', async () => {
    const queue = keyedQueue();
    const started: string[] = [];
    const first = deferred<number>();
    const a1 = queue.run('a', () => (started.push('a1'), first.promise));
    const a2 = queue.run('a', async () => (started.push('a2'), 2));
    const b1 = queue.run('b', async () => (started.push('b1'), 3));
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual(['a1', 'b1']);
    first.resolve(1);
    expect(await Promise.all([a1, a2, b1])).toEqual([1, 2, 3]);
    expect(started).toEqual(['a1', 'b1', 'a2']);
  });

  it('runs the next task after a failed one, and holds no key once idle', async () => {
    const queue = keyedQueue();
    const failed = queue.run('a', async () => {
      throw new Error('boom');
    });
    const next = queue.run('a', async () => 'ok');
    expect(queue.size).toBe(1);
    await expect(failed).rejects.toThrow('boom');
    expect(await next).toBe('ok');
    await new Promise((r) => setTimeout(r, 0));
    expect(queue.size).toBe(0);
  });
});
