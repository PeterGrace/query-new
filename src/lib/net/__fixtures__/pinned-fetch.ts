import net, { type LookupFunction } from 'node:net';
import type { FetchLike } from '../guarded-fetch';

/**
 * pinnedFetch for suites that stub global fetch and answer DNS themselves
 * (answerDns): resolves the URL's name through `lookup` as the socket would,
 * so a refusal still comes from there, then sends through the global fetch
 * the suite stubbed. Use with
 * vi.mock('@/lib/net/pinned-fetch', () => import('@/lib/net/__fixtures__/pinned-fetch')).
 */
export function pinnedFetch(lookup: LookupFunction): FetchLike {
  return async (input, init) => {
    const host = new URL(input instanceof Request ? input.url : String(input)).hostname.replace(/^\[(.*)\]$/, '$1');
    // Sockets skip lookup for IP literals.
    if (!net.isIP(host)) {
      await new Promise<void>((resolve, reject) => lookup(host, { all: true }, (error) => (error ? reject(new TypeError('fetch failed', { cause: error })) : resolve())));
    }
    return fetch(input, init);
  };
}
