/**
 * Assigns each run event its `seq` and hands it to `write` (insert + NOTIFY),
 * one write at a time.
 *
 * Both stream routes read run_events with `seq > lastSeq`, which only works
 * if rows commit in seq order. Concurrency-safe tools and sub-agents emit in
 * parallel, and a large tool_result insert finishes after a small one that
 * was emitted later — the reader then advances past the late row and never
 * sends it. Chaining writes keeps commit order equal to seq order.
 */
export function createRunEventWriter<T>(
  write: (seq: number, chunk: T) => Promise<void>,
): (chunk: T) => Promise<void> {
  let seq = 0;
  let tail: Promise<unknown> = Promise.resolve();
  return (chunk: T) => {
    const assigned = ++seq;
    const written = tail.then(() => write(assigned, chunk));
    // A failed write rejects its own caller but must not stall later events.
    tail = written.catch(() => {});
    return written;
  };
}
