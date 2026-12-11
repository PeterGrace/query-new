import { describe, expect, it } from 'vitest';
import { createRunEventWriter } from './run-events';

// Resolves after `ms`, standing in for an insert whose latency scales with
// payload size (tool_result rows carry the raw, untruncated tool data).
function after(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('createRunEventWriter', () => {
  it('commits concurrently emitted events in seq order', async () => {
    const committed: number[] = [];
    const emit = createRunEventWriter<{ bytes: number }>(async (seq, chunk) => {
      await after(chunk.bytes > 1000 ? 30 : 1);
      committed.push(seq);
    });

    // Two concurrency-safe tools finishing in the same tick: the first result
    // is large (slow insert), the second small (fast insert).
    await Promise.all([emit({ bytes: 200_000 }), emit({ bytes: 200 })]);

    expect(committed).toEqual([1, 2]);
  });

  it('keeps writing later events after one write fails', async () => {
    const committed: number[] = [];
    const emit = createRunEventWriter<{ fail: boolean }>(async (seq, chunk) => {
      if (chunk.fail) throw new Error('insert failed');
      committed.push(seq);
    });

    const failed = emit({ fail: true });
    const next = emit({ fail: false });

    await expect(failed).rejects.toThrow('insert failed');
    await next;
    expect(committed).toEqual([2]);
  });
});
