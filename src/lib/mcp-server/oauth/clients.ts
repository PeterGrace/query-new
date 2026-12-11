import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Dynamic client registration (RFC 7591), without a table.
 *
 * Every MCP client registers itself before its first sign-in, from an
 * endpoint that has to be public. Storing those registrations would make
 * /api/oauth/register an unauthenticated INSERT, the hole
 * auth-failure-throttle.ts exists to close for /mcp. So the client_id *is*
 * the registration: its name and redirect URIs, signed with a key derived
 * from AUTH_SECRET. Verifying one costs an HMAC and no query.
 *
 * Nothing is granted by registering: a client_id only lets a client ask a
 * signed-in user for approval, and the code that approval yields can only be
 * sent to one of the redirect URIs signed into it.
 *
 * Rotating AUTH_SECRET invalidates every client_id; clients then have to
 * register again, and grants already issued keep working (they are rows).
 *
 * Format: `qnc1.` + base64url(json payload) + `.` + base64url(HMAC-SHA256)
 */
const CLIENT_ID_PREFIX = 'qnc1.';
const PURPOSE = 'query-new:mcp-oauth-client';

// Small enough that a client_id fits in /oauth/authorize's request line
// (nginx's default buffer is 8 KB) and in a token request body.
const MAX_REDIRECT_URIS = 5;
const MAX_REDIRECT_URI_LENGTH = 512;
const MAX_REGISTRATION_BYTES = 2048;
const MAX_CLIENT_NAME_LENGTH = 100;
const DEFAULT_CLIENT_NAME = 'MCP client';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface OAuthClient {
  name: string;
  redirectUris: string[];
}

export class ClientMetadataError extends Error {
  constructor(readonly error: 'invalid_redirect_uri' | 'invalid_client_metadata', message: string) {
    super(message);
    this.name = 'ClientMetadataError';
  }
}

/**
 * Whether a client may receive codes at `uri`: https anywhere, or plain http
 * only on loopback for native apps (RFC 8252 §7.3). No fragment (RFC 6749
 * §3.1.2) and no userinfo. Custom schemes are refused: any app could claim one.
 */
export function isAllowedRedirectUri(uri: string): boolean {
  if (uri.length > MAX_REDIRECT_URI_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || uri.includes('#') || url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Whether `requested` is one of a client's registered redirect URIs. Exact
 * match, except that a loopback URI may differ in port (RFC 8252 §7.3):
 * native clients such as Claude Code listen on a new port each time.
 */
export function matchesRegisteredRedirectUri(requested: string, registered: string[]): boolean {
  if (!isAllowedRedirectUri(requested)) return false;
  if (registered.includes(requested)) return true;
  const url = new URL(requested);
  if (url.protocol !== 'http:') return false;
  return registered.some((uri) => {
    const candidate = new URL(uri);
    return (
      candidate.protocol === 'http:' &&
      LOOPBACK_HOSTS.has(candidate.hostname) &&
      candidate.hostname === url.hostname &&
      candidate.pathname === url.pathname &&
      candidate.search === url.search
    );
  });
}

function stringList(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
    throw new ClientMetadataError('invalid_client_metadata', `${field} must be an array of strings`);
  }
  return value;
}

/** The registration request's metadata, validated. Throws ClientMetadataError. */
export function validateClientMetadata(body: unknown): OAuthClient {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ClientMetadataError('invalid_client_metadata', 'Expected a JSON object');
  }
  const meta = body as Record<string, unknown>;

  const redirectUris = stringList(meta.redirect_uris, 'redirect_uris');
  if (!redirectUris || redirectUris.length === 0) {
    throw new ClientMetadataError('invalid_redirect_uri', 'redirect_uris is required');
  }
  if (redirectUris.length > MAX_REDIRECT_URIS) {
    throw new ClientMetadataError('invalid_redirect_uri', `At most ${MAX_REDIRECT_URIS} redirect_uris`);
  }
  const refused = redirectUris.find((uri) => !isAllowedRedirectUri(uri));
  if (refused !== undefined) {
    throw new ClientMetadataError('invalid_redirect_uri', 'Redirect URIs must be https, or http on localhost, with no fragment');
  }

  const grantTypes = stringList(meta.grant_types, 'grant_types');
  if (grantTypes && (!grantTypes.includes('authorization_code') || grantTypes.some((g) => g !== 'authorization_code' && g !== 'refresh_token'))) {
    throw new ClientMetadataError('invalid_client_metadata', 'Only the authorization_code and refresh_token grant types are supported');
  }
  const responseTypes = stringList(meta.response_types, 'response_types');
  if (responseTypes && responseTypes.some((r) => r !== 'code')) {
    throw new ClientMetadataError('invalid_client_metadata', 'Only the code response type is supported');
  }

  const client = { name: clientName(meta.client_name), redirectUris: [...new Set(redirectUris)] };
  if (Buffer.byteLength(JSON.stringify(client), 'utf8') > MAX_REGISTRATION_BYTES) {
    throw new ClientMetadataError('invalid_client_metadata', 'Client metadata is too large');
  }
  return client;
}

/**
 * A display name the client chose: anyone can register as "Claude", which is
 * why the consent page shows the redirect host next to it. Control and
 * bidi-override characters are dropped so it can't disguise itself.
 */
function clientName(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_CLIENT_NAME;
  const cleaned = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  return cleaned.slice(0, MAX_CLIENT_NAME_LENGTH) || DEFAULT_CLIENT_NAME;
}

function signingKey(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET is not set; cannot sign or verify OAuth client ids');
  // A purpose-bound key, like src/lib/impersonation-token.ts: never AUTH_SECRET raw.
  return createHmac('sha256', secret).update(PURPOSE).digest();
}

function sign(payload: string): Buffer {
  return createHmac('sha256', signingKey()).update(payload).digest();
}

export function issueClientId(client: OAuthClient, nowMs: number = Date.now()): string {
  const payload = Buffer.from(
    JSON.stringify({ v: 1, n: client.name, r: client.redirectUris, iat: Math.floor(nowMs / 1000) }),
    'utf8',
  ).toString('base64url');
  return `${CLIENT_ID_PREFIX}${payload}.${sign(payload).toString('base64url')}`;
}

/** The registration a client_id carries, or null if it isn't one we signed. */
export function verifyClientId(clientId: string | null | undefined): OAuthClient | null {
  if (!clientId?.startsWith(CLIENT_ID_PREFIX)) return null;
  const parts = clientId.slice(CLIENT_ID_PREFIX.length).split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;

  const expected = sign(payload);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  try {
    const data: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || typeof data !== 'object') return null;
    const { v, n, r } = data as Record<string, unknown>;
    if (v !== 1 || typeof n !== 'string' || !Array.isArray(r) || !r.every((u) => typeof u === 'string')) return null;
    // Checked again, so a policy tightened since the client registered applies
    // to its next sign-in too. (Refreshes don't verify the client_id at all.)
    if (r.length === 0 || !r.every(isAllowedRedirectUri)) return null;
    return { name: n, redirectUris: r };
  } catch {
    return null;
  }
}

/** What grants and codes store to bind themselves to a client. */
export function clientHash(clientId: string): string {
  return createHash('sha256').update(clientId, 'utf8').digest('hex');
}
