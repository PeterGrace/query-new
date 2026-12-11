import { matchesRegisteredRedirectUri, verifyClientId, type OAuthClient } from './clients';
import { isValidCodeChallenge } from './pkce';

/**
 * Validates an authorization request (RFC 6749 §4.1.1, plus PKCE and RFC 8707
 * `resource`). Shared by the consent page, which shows it, and the POST that
 * approves it, which must not trust the page's hidden fields: both run the
 * same checks on the same parameters.
 *
 * Every error is shown to the user, never redirected to the client. Anyone
 * can register a client with any https redirect URI, so redirecting errors
 * would let a link to this page bounce a signed-in user to any site without a
 * click (RFC 9700 §4.11.2). The client's redirect URI is only followed after
 * the user chooses Approve or Cancel.
 */
export interface AuthorizeRequest {
  clientId: string;
  client: OAuthClient;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
}

export type AuthorizeParse = { ok: true; request: AuthorizeRequest } | { ok: false; show: string };

// Small enough that a full sign-in round trip (/login?returnTo=…, carried in
// Auth.js's callback-url cookie) stays under the browser's 4 KB cookie limit.
const MAX_STATE_LENGTH = 512;

export function parseAuthorizeRequest(get: (name: string) => string | null | undefined, resource: string): AuthorizeParse {
  const fail = (show: string) => ({ ok: false as const, show });

  const clientId = get('client_id') ?? '';
  const client = verifyClientId(clientId);
  if (!client) return fail('This app is not registered with this server. Remove the connector and add it again.');

  // Optional only when the client registered exactly one (RFC 6749 §3.1.2.3).
  const requested = get('redirect_uri');
  const redirectUri = requested ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : null);
  if (!redirectUri || !matchesRegisteredRedirectUri(redirectUri, client.redirectUris)) {
    return fail('The app asked to send you back to an address it did not register.');
  }

  const state = get('state') ?? null;
  if (state && state.length > MAX_STATE_LENGTH) return fail('The app sent a malformed request (state is too long).');
  if (get('response_type') !== 'code') return fail('The app sent a malformed request (only response_type=code is supported).');
  if (get('code_challenge_method') !== 'S256') return fail('The app sent a malformed request (PKCE with S256 is required).');
  const codeChallenge = get('code_challenge');
  if (!isValidCodeChallenge(codeChallenge)) return fail('The app sent a malformed request (code_challenge is missing or malformed).');
  const target = get('resource');
  if (target && target.replace(/\/+$/, '') !== resource) return fail(`The app asked for a resource this server doesn't have. Its address is ${resource}.`);

  return { ok: true, request: { clientId, client, redirectUri, state, codeChallenge } };
}

/**
 * `redirectUri` with the response's parameters added to its query, keeping
 * any query it registered with. `iss` is RFC 9207's mix-up defence.
 */
export function authorizationRedirect(redirectUri: string, params: Record<string, string | null | undefined>): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value != null) url.searchParams.set(key, value);
  }
  return url.toString();
}
