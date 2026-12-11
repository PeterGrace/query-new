import { describe, expect, it } from 'vitest';
import { cappedStream, readCapped } from './read-capped';

/** A body read with a cap: whole under it, null and the stream cancelled past it. */

function chunked(chunks: number[], onCancel: () => void) {
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const size = chunks.shift();
      if (size === undefined) controller.close();
      else controller.enqueue(new Uint8Array(size).fill(1));
    },
    cancel: onCancel,
  });
  return new Request('http://localhost/', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
}

describe('cappedStream', () => {
  it('passes the whole body through when it fits', async () => {
    const { body, exceeded } = cappedStream(chunked([3, 4], () => {}), 7);
    expect(new Uint8Array(await new Response(body).arrayBuffer())).toEqual(new Uint8Array(7).fill(1));
    expect(exceeded()).toBe(false);
  });

  it('errors, says so and cancels the source once the body passes the cap', async () => {
    let cancelled = false;
    const { body, exceeded } = cappedStream(chunked([4, 4, 4], () => (cancelled = true)), 7);
    await expect(new Response(body).arrayBuffer()).rejects.toThrow();
    expect(exceeded()).toBe(true);
    expect(cancelled).toBe(true);
  });
});

describe('readCapped', () => {
  it('returns the whole body when it fits', async () => {
    const body = await readCapped(chunked([3, 4], () => {}), 7);
    expect(body).toEqual(new Uint8Array(7).fill(1));
  });

  it('returns null and cancels the stream once the body passes the cap', async () => {
    let cancelled = false;
    expect(await readCapped(chunked([4, 4, 4], () => (cancelled = true)), 7)).toBeNull();
    expect(cancelled).toBe(true);
  });

  it('returns an empty body for a request without one', async () => {
    expect(await readCapped(new Request('http://localhost/'), 7)).toEqual(new Uint8Array());
  });
});
