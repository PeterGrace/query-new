/**
 * `promise`, or a rejection once `ms` pass without it settling. It only stops
 * waiting: the work itself goes on, so cancel it at the source when it holds
 * anything (a connection, a lock).
 */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
