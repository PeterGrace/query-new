/**
 * Runs tasks one after another per key, in call order; a failed one doesn't
 * stop the next. A key is held only while something for it is queued or
 * running.
 */
export function keyedQueue() {
  const tails = new Map<string, Promise<void>>();
  return {
    run<T>(key: string, task: () => Promise<T>): Promise<T> {
      const result = (tails.get(key) ?? Promise.resolve()).then(task);
      const tail = result.then(
        () => {},
        () => {},
      );
      tails.set(key, tail);
      void tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key);
      });
      return result;
    },
    /** Keys with something queued or running. */
    get size(): number {
      return tails.size;
    },
  };
}
