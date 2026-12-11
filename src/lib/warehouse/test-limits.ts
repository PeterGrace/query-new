// "Test connection" signs in to the customer's database, so each admin gets
// one test at a time and TESTS_PER_WINDOW per WINDOW_MS, across Settings →
// Warehouse and Settings → Databases. Per process, which is enough to stop a
// stuck button or a script from hammering the database's login endpoint.

const TESTS_PER_WINDOW = 6;
const WINDOW_MS = 60_000;

declare global {
  var _warehouseTestLimits: { running: Set<string>; recent: Map<string, number[]> } | undefined;
}

function limits() {
  globalThis._warehouseTestLimits ??= { running: new Set(), recent: new Map() };
  return globalThis._warehouseTestLimits;
}

/** Reserves a test for `email`, or says why not. Every reservation is ended with endConnectionTest. */
export function admitConnectionTest(email: string): string | null {
  const { running, recent } = limits();
  if (running.has(email)) return 'A connection test is already running. Wait for it to finish.';
  const now = Date.now();
  const inWindow = (recent.get(email) ?? []).filter((t) => now - t < WINDOW_MS);
  if (inWindow.length >= TESTS_PER_WINDOW) {
    recent.set(email, inWindow);
    return `Too many connection tests (${TESTS_PER_WINDOW} a minute). Wait a minute and try again.`;
  }
  running.add(email);
  recent.set(email, [...inWindow, now]);
  return null;
}

export function endConnectionTest(email: string): void {
  limits().running.delete(email);
}
