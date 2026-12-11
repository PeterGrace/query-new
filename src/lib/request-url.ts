import { headers } from 'next/headers';
import { getAppUrl } from '@/lib/app-url';

/**
 * Base URL of the host a request actually arrived on.
 *
 * `getAppUrl()` answers a different question: what URL should a link work from
 * when there is no request to read — a Slack DM, a background job. Its fallback
 * is the production host, which is right for those callers and wrong for
 * anything derived from a request on a preview deploy: `APP_URL` is unset in the
 * preview overlay, and the per-PR hostname isn't known at build time anyway, so
 * a preview would hand out production URLs.
 *
 * Only use these for display. The Host header is client-supplied, so it must not
 * feed anything security-sensitive (auth redirects, emails, token audiences) —
 * a spoofed value would follow it. Showing a user their own hostname back is
 * safe; nginx already routed the request by that host to get here.
 */

/**
 * Reads the ambient request via `next/headers`. For server components, which
 * have no `Request` object to hand. Falls back to `getAppUrl()` outside a
 * request scope.
 */
export async function getRequestAppUrl(): Promise<string> {
  try {
    const h = await headers();
    return baseUrlFromHeaders((k) => h.get(k));
  } catch {
    // headers() throws when there is no request scope (static render, cron job).
    return getAppUrl();
  }
}

/**
 * Reads an explicit `Request`. Preferred wherever one is in scope — a route
 * handler and anything it calls — because it does not depend on Next's
 * AsyncLocalStorage surviving through third-party framing (e.g. the MCP SDK's
 * transport and tool callbacks), where a lost context would silently fall back
 * to the production URL.
 */
export function getRequestAppUrlFrom(request: Request): string {
  return baseUrlFromHeaders((k) => request.headers.get(k));
}

/**
 * The request's base URL when its host is one we serve, else `getAppUrl()`.
 * For links that reach someone other than the requester (a mention DM, what
 * the agent writes into a shared paper or chat), where a forged
 * `X-Forwarded-Host` would otherwise put another site's link in a message
 * from the app. Trusted: `APP_URL`'s host, and `TRUSTED_APP_HOSTS`, a comma-
 * separated list of hosts where `*.example.com` matches any subdomain (set on
 * previews, so their links point at themselves).
 */
export function getTrustedRequestAppUrlFrom(request: Request): string {
  return trustedBaseUrlFromHeaders((k) => request.headers.get(k));
}

/** getTrustedRequestAppUrlFrom for server components, from the ambient request. */
export async function getTrustedRequestAppUrl(): Promise<string> {
  try {
    const h = await headers();
    return trustedBaseUrlFromHeaders((k) => h.get(k));
  } catch {
    return getAppUrl();
  }
}

function trustedBaseUrlFromHeaders(get: (key: string) => string | null): string {
  const fallback = getAppUrl();
  const raw = (get('x-forwarded-host') ?? get('host'))?.split(',')[0]?.trim().toLowerCase();
  if (!raw) return fallback;
  let url: URL;
  try {
    url = new URL(baseUrlFromHeaders(get));
  } catch {
    return fallback;
  }
  // The header must be a bare host[:port]: anything URL parsing would cut off
  // (a path, userinfo, a Slack "<url|text>" delimiter) means it was forged.
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !/^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/.test(raw)) return fallback;
  // The parsed origin, never the header text.
  return isTrustedHost(url.host, fallback) ? url.origin : fallback;
}

/**
 * `baseUrl` (getRequestAppUrlFrom's) when its host is one we serve, else
 * `getAppUrl()`, as getTrustedRequestAppUrlFrom decides: for a caller handed
 * the URL and not the request (the MCP tools), whose links reach others.
 */
export function trustedAppUrl(baseUrl: string): string {
  const fallback = getAppUrl();
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return fallback;
  }
  return (url.protocol === 'https:' || url.protocol === 'http:') && isTrustedHost(url.host, fallback) ? url.origin : fallback;
}

function isTrustedHost(host: string, appUrl: string): boolean {
  try {
    if (new URL(appUrl).host.toLowerCase() === host) return true;
  } catch {
    // An unparseable APP_URL trusts nothing by itself.
  }
  const hostname = host.split(':')[0];
  return (process.env.TRUSTED_APP_HOSTS ?? '')
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
    .some((pattern) => (pattern.startsWith('*.') ? hostname.endsWith(pattern.slice(1)) : host === pattern || hostname === pattern));
}

function baseUrlFromHeaders(get: (key: string) => string | null): string {
  // x-forwarded-host wins: nginx sets it when it rewrites Host. Either may be
  // a comma-separated list after multiple proxies — the first entry is the
  // original client-facing host.
  const forwarded = get('x-forwarded-host') ?? get('host');
  const host = forwarded?.split(',')[0]?.trim();

  if (!host) return getAppUrl();

  const proto = get('x-forwarded-proto')?.split(',')[0]?.trim() ?? defaultProtoFor(host);
  return `${proto}://${host}`;
}

function defaultProtoFor(host: string): string {
  const hostname = host.split(':')[0];
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
    ? 'http'
    : 'https';
}
