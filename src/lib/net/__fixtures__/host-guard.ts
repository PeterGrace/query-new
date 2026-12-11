import dns from 'node:dns';
import { vi } from 'vitest';
import { createHostGuard, type HostGuard, type ResolveHost } from '../host-policy';

/**
 * Lets every host through, for suites whose server is a local stand-in
 * (127.0.0.1, a PGlite socket) or whose client never dials (fake hosts such as
 * db.example.com). The host policy's own tests use the real guard.
 */
export const ANY_HOST: HostGuard = {
  check: async () => {},
  lookup: () => dns.lookup,
};

/** A resolver that answers from `table` (name → addresses) and fails like DNS for any other name; `calls` records each name asked. */
export function fakeResolve(table: Record<string, string | string[] | (() => string | string[])>): ResolveHost & { calls: string[] } {
  const calls: string[] = [];
  const resolve = async (hostname: string) => {
    calls.push(hostname);
    const entry = table[hostname];
    if (entry === undefined) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND', hostname });
    const value = typeof entry === 'function' ? entry() : entry;
    return (Array.isArray(value) ? value : [value]).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  return Object.assign(resolve, { calls });
}

/**
 * Answers the real guard's DNS (dns.promises.lookup) from `table` until
 * vi.restoreAllMocks; returns the names asked. For code that uses the default
 * hostGuard rather than taking one.
 */
export function answerDns(table: Parameters<typeof fakeResolve>[0]): string[] {
  const resolve = fakeResolve(table);
  vi.spyOn(dns.promises, 'lookup').mockImplementation((async (hostname: string, options?: { all?: boolean }) => {
    const all = await resolve(hostname);
    return options?.all ? all : all[0];
  }) as never);
  return resolve.calls;
}

/** The real guard over fakeResolve(table). */
export function guardResolving(table: Parameters<typeof fakeResolve>[0]): HostGuard & { calls: string[] } {
  const resolve = fakeResolve(table);
  return Object.assign(createHostGuard(resolve), { calls: resolve.calls });
}
