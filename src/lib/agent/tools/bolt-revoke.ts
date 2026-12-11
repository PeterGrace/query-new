import { discoverOAuthServerInfo, selectClientAuthMethod } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { BOLT_MCP_URL, boltFetch, type BoltOAuthState, type BoltStateStore } from './bolt';

// Server-only: Disconnect for the Bolt connection. Deleting the stored tokens
// alone leaves them valid at Bolt, so a refresh token that leaked (a log, a
// backup of org_secrets) would keep working. After the delete, the tokens it
// removed are revoked at Bolt's revocation endpoint (RFC 7009), named by its
// authorization server metadata and reached only through boltFetch. A failed
// revocation is logged, never with a token, and the connection stays deleted.
// Its outcome (BoltRevocation) goes on the disconnect audit event. A run whose
// refresh Bolt answers after the delete revokes the tokens it got the same
// way (BoltOAuthProvider.saveTokens), since nothing stores them.

/** Longest the revocation (discovery and both requests) may hold up a Disconnect. */
export const REVOKE_TIMEOUT_MS = 5_000;

/** Refresh token first: revoking it ends the grant, where Bolt ties the two together. */
const REVOKED = ['refresh_token', 'access_token'] as const;

type TokenHint = (typeof REVOKED)[number];

/** How a revocation went, as reason codes for the audit event: never a token, a client secret or Bolt's error text. */
export type BoltRevocation =
  | { revoked: 'ok' }
  /** Not attempted: nothing to revoke, no client to authenticate as (tokens stored without their registration), or no endpoint in Bolt's metadata. */
  | { revoked: 'skipped'; reason: 'no_tokens' | 'no_client' | 'no_revocation_endpoint' }
  | { revoked: 'failed'; reason: 'discovery_failed' }
  /** `failed`: the tokens Bolt didn't revoke; `status`: Bolt's HTTP status when the first of them was refused. */
  | { revoked: 'failed'; reason: 'refused' | 'request_failed'; failed: TokenHint[]; status?: number };

/**
 * Deletes the org's connection under the store's lock and returns what it
 * deleted, so the tokens revoked are exactly the ones removed: a refresh that
 * lands meanwhile can't leave live tokens stored, or get them revoked.
 */
export async function clearBoltConnection(store: BoltStateStore): Promise<BoltOAuthState> {
  let removed: BoltOAuthState = {};
  // update() reruns `change` when another write got in first; the last run is the one written.
  await store.update((latest) => {
    removed = latest;
    return {};
  });
  return removed;
}

/**
 * Revokes `state`'s tokens at Bolt, authenticating as the client they were
 * issued to, the way its registration says (token_endpoint_auth_method).
 * Never throws: Disconnect goes on either way.
 */
export async function revokeBoltTokens(state: BoltOAuthState): Promise<BoltRevocation> {
  return revokeTokensIssuedTo(state.tokens, state.redirectUri ? state.clients?.[state.redirectUri] : undefined);
}

/** revokeBoltTokens for tokens and the client they were issued to, given apart. Never throws. */
export async function revokeTokensIssuedTo(issued: OAuthTokens | undefined, client: OAuthClientInformationMixed | undefined): Promise<BoltRevocation> {
  const tokens = REVOKED.flatMap((hint) => {
    const token = issued?.[hint];
    return token ? [{ hint, token }] : [];
  });
  if (tokens.length === 0) return { revoked: 'skipped', reason: 'no_tokens' };
  if (!client) {
    console.warn('[bolt] not revoking the disconnected tokens at Bolt: the client they were issued to is not stored');
    return { revoked: 'skipped', reason: 'no_client' };
  }
  const deadline = AbortSignal.timeout(REVOKE_TIMEOUT_MS);
  const fetchFn: typeof fetch = (input, init) => boltFetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline });
  let endpoint: string;
  let authMethods: string[];
  try {
    const { authorizationServerMetadata: metadata } = await discoverOAuthServerInfo(BOLT_MCP_URL, { fetchFn });
    // The SDK answers undefined, rather than throwing, when no metadata URL could be fetched (Bolt down, a network error).
    if (!metadata) {
      console.warn('[bolt] not revoking the disconnected tokens at Bolt: its authorization server metadata could not be read');
      return { revoked: 'failed', reason: 'discovery_failed' };
    }
    // RFC 8414 metadata only: the SDK's schema for OpenID discovery drops revocation_endpoint.
    if (!('revocation_endpoint' in metadata) || !metadata.revocation_endpoint) {
      console.warn('[bolt] not revoking the disconnected tokens at Bolt: its authorization server metadata names no revocation_endpoint');
      return { revoked: 'skipped', reason: 'no_revocation_endpoint' };
    }
    endpoint = metadata.revocation_endpoint;
    authMethods = metadata.revocation_endpoint_auth_methods_supported ?? [];
  } catch (err) {
    console.warn(`[bolt] not revoking the disconnected tokens at Bolt: discovery failed: ${messageOf(err)}`);
    return { revoked: 'failed', reason: 'discovery_failed' };
  }
  const failed: TokenHint[] = [];
  let firstFailure: { reason: 'refused'; status: number } | { reason: 'request_failed' } | undefined;
  for (const { hint, token } of tokens) {
    try {
      const res = await fetchFn(endpoint, { method: 'POST', ...revocationRequest(client, authMethods, hint, token) });
      if (res.ok) {
        await res.body?.cancel();
        continue;
      }
      console.warn(`[bolt] Bolt refused to revoke the disconnected ${hint}: HTTP ${res.status}${await oauthErrorCode(res)}`);
      failed.push(hint);
      firstFailure ??= { reason: 'refused', status: res.status };
    } catch (err) {
      console.warn(`[bolt] could not revoke the disconnected ${hint} at Bolt: ${messageOf(err)}`);
      failed.push(hint);
      firstFailure ??= { reason: 'request_failed' };
    }
  }
  return firstFailure ? { revoked: 'failed', ...firstFailure, failed } : { revoked: 'ok' };
}

/** The revocation request's headers and form body, with the client's authentication (as the SDK applies it to token requests). */
function revocationRequest(client: OAuthClientInformationMixed, authMethods: string[], hint: string, token: string): { headers: Headers; body: URLSearchParams } {
  const headers = new Headers({ 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' });
  const body = new URLSearchParams({ token, token_type_hint: hint });
  const method = selectClientAuthMethod(client, authMethods);
  if (method === 'client_secret_basic') {
    if (!client.client_secret) throw new Error('client_secret_basic authentication needs a client secret, and none is stored');
    headers.set('authorization', `Basic ${btoa(`${client.client_id}:${client.client_secret}`)}`);
  } else {
    body.set('client_id', client.client_id);
    if (method === 'client_secret_post' && client.client_secret) body.set('client_secret', client.client_secret);
  }
  return { headers, body };
}

/** ` <error>` from an OAuth error body, when it is a plain error code: nothing else of the body is logged. */
async function oauthErrorCode(res: Response): Promise<string> {
  try {
    const error = (JSON.parse(await res.text()) as { error?: unknown }).error;
    return typeof error === 'string' && /^[\w.-]{1,64}$/.test(error) ? ` ${error}` : '';
  } catch {
    return '';
  }
}

/** An error's message: boltFetch's and fetch's name a host or a cause, never a request body. */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
