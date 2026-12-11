import { NextResponse } from 'next/server';
import { requestOrigin } from '@/lib/http/same-origin';
import { getTrustedRequestAppUrlFrom } from '@/lib/request-url';

// Shared by the Bolt OAuth routes (start, callback, disconnect): Settings →
// Admin → Connectors' Connect Bolt. Only Bolt connects this way.

export const OAUTH_CONNECTOR = 'bolt';
const CALLBACK_PATH = `/api/admin/connectors/${OAUTH_CONNECTOR}/oauth/callback`;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function oauthConnectorOr404(name: string): NextResponse | null {
  return name === OAUTH_CONNECTOR ? null : NextResponse.json({ error: `Connector "${name}" does not connect with OAuth` }, { status: 404 });
}

/**
 * Where Bolt sends the admin back, for the start request (a POST from the
 * Connectors page): the page's own origin, so local, each preview and prod
 * each get their own. Previews have no APP_URL or TRUSTED_APP_HOSTS, so the
 * trusted-host fallback alone would name production.
 *
 * From `Origin`, which the browser sets and page script can't, and only when
 * it is the origin the request arrived on (or the trusted one): checked here,
 * not left to src/proxy.ts. https, or http on a loopback host. The callback
 * reuses the value stored with the pending authorization.
 */
export function oauthRedirectUri(request: Request): string {
  const trusted = getTrustedRequestAppUrlFrom(request);
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      const url = new URL(origin);
      const scheme = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
      const ours = url.origin === requestOrigin(request) || url.origin === new URL(trusted).origin;
      if (scheme && url.origin === origin && ours) return `${url.origin}${CALLBACK_PATH}`;
    } catch {
      // Not an origin: the fallback below.
    }
  }
  return `${trusted}${CALLBACK_PATH}`;
}

/**
 * Back to the Connectors page, with the outcome code in the query. A relative
 * Location: the browser stays on the host the callback came back to, with no
 * host read from the request.
 */
export function backToConnectors(query: Record<string, string>): Response {
  const params = new URLSearchParams(query);
  return new Response(null, { status: 303, headers: { Location: `/settings/admin/connectors?${params.toString()}` } });
}
