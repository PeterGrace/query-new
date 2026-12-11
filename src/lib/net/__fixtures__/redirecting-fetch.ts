import { vi } from 'vitest';

/**
 * A fetch stand-in that handles redirects as fetch does (WHATWG Fetch, step
 * "HTTP-redirect fetch"): `routes` maps a URL to its response, or answers it
 * (404 for any other URL), and a 3xx with a Location is followed with `redirect: 'follow'` (the
 * default), throws with 'error', and is returned with 'manual'. `visited`
 * records every URL requested, the hops a redirect takes included.
 */
export function redirectingFetch(routes: Record<string, () => Response> | ((url: URL) => Response | undefined)) {
  const visited: string[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    let url = new URL(input instanceof Request ? input.url : String(input)).href;
    for (let hop = 0; hop <= 20; hop++) {
      visited.push(url);
      const response = (typeof routes === 'function' ? routes(new URL(url)) : routes[url]?.()) ?? new Response('not found', { status: 404 });
      const location = response.headers.get('location');
      if (response.status < 300 || response.status > 399 || !location) return response;
      if (init?.redirect === 'error') throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') });
      if (init?.redirect === 'manual') return response;
      url = new URL(location, url).href;
    }
    throw new TypeError('fetch failed', { cause: new Error('redirect count exceeded') });
  });
  return Object.assign(fetch, { visited });
}

/** A 302 to `location`. */
export const redirectTo = (location: string) => () => new Response(null, { status: 302, headers: { location } });
