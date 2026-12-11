import { describe, expect, it } from 'vitest';
import { outputBudget, streamOutput } from './stream-output';

/** Unread output of paper streams, per stream and for the process. */

function controller() {
  const enqueued: Uint8Array[] = [];
  return { enqueued, c: { enqueue: (chunk: Uint8Array) => enqueued.push(chunk) } as unknown as ReadableStreamDefaultController<Uint8Array> };
}

const bytes = (n: number) => new Uint8Array(n);

describe('outputBudget', () => {
  it('counts a chunk queued for many streams once, and refuses one that would pass it', () => {
    const budget = outputBudget(100);
    const shared = bytes(60);
    expect(budget.hold(shared)).toBe(true);
    expect(budget.hold(shared)).toBe(true);
    expect(budget.bytes).toBe(60);
    expect(budget.hold(bytes(60))).toBe(false);
    expect(budget.bytes).toBe(60);
    budget.release(shared);
    expect(budget.bytes).toBe(60);
    budget.release(shared);
    expect(budget.bytes).toBe(0);
  });
});

describe('streamOutput', () => {
  it('hands a chunk only when the reader asks, and counts it until the reader asks again', () => {
    const budget = outputBudget(1000);
    const { c, enqueued } = controller();
    const out = streamOutput(c, { budget, maxBytes: 500 });
    const state = bytes(300);
    expect(out.write(state)).toBe(true);
    expect(enqueued).toHaveLength(0);
    out.pull();
    expect(enqueued).toEqual([state]);
    // Handed, not taken yet: a slow socket still holds it.
    expect(budget.bytes).toBe(300);
    out.pull();
    expect(budget.bytes).toBe(0);
    // The reader is waiting: the next chunk goes straight to it.
    const update = bytes(10);
    out.write(update);
    expect(enqueued).toEqual([state, update]);
  });

  it("refuses a chunk past the stream's own limit or the process's", () => {
    const budget = outputBudget(500);
    const a = streamOutput(controller().c, { budget, maxBytes: 400 });
    expect(a.write(bytes(300))).toBe(true);
    expect(a.write(bytes(200))).toBe(false);
    const b = streamOutput(controller().c, { budget, maxBytes: 400 });
    expect(b.write(bytes(250))).toBe(false);
    a.clear();
    expect(budget.bytes).toBe(0);
    expect(b.write(bytes(250))).toBe(true);
  });

  it('drops what is queued when the stream closes, and hands over only its closing line', () => {
    const budget = outputBudget(1000);
    const { c, enqueued } = controller();
    const out = streamOutput(c, { budget, maxBytes: 1000 });
    out.write(bytes(500));
    out.write(bytes(7));
    const revoked = bytes(3);
    out.end(revoked);
    // Handed over, the backlog would sit in the response uncounted until the reader took it.
    expect(enqueued).toEqual([revoked]);
    expect(budget.bytes).toBe(0);
    expect(out.bytes).toBe(0);
    expect(out.write(bytes(1))).toBe(true);
    expect(enqueued).toEqual([revoked]);
  });

  it('keeps a chunk handed and not taken counted past the close, and closes once the reader takes it', () => {
    const budget = outputBudget(1000);
    const { c, enqueued } = controller();
    const out = streamOutput(c, { budget, maxBytes: 1000 });
    const state = bytes(400);
    out.write(state);
    out.pull();
    out.write(bytes(100));
    const revoked = bytes(3);
    let closed = 0;
    out.end(revoked, () => closed++);
    // The response still holds the state line: counted, and nothing after it yet.
    expect(budget.bytes).toBe(400);
    expect(enqueued).toEqual([state]);
    expect(closed).toBe(0);
    out.pull();
    expect(budget.bytes).toBe(0);
    expect(enqueued).toEqual([state, revoked]);
    expect(closed).toBe(1);
    out.pull();
    out.clear();
    expect(closed).toBe(1);
  });

  it('gives a held chunk back and closes when the reader goes before taking it', () => {
    const budget = outputBudget(1000);
    const { c, enqueued } = controller();
    const out = streamOutput(c, { budget, maxBytes: 1000 });
    out.write(bytes(400));
    out.pull();
    let closed = 0;
    out.end(bytes(3), () => closed++);
    out.clear();
    expect(budget.bytes).toBe(0);
    expect(closed).toBe(1);
    expect(enqueued).toHaveLength(1);
  });
});
