import { verifyClientId } from '@/lib/mcp-server/oauth/clients';
import { oauthUrlsFor } from '@/lib/mcp-server/oauth/config';
import { exchangeAuthorizationCode, OAuthGrantError, refreshGrant } from '@/lib/mcp-server/oauth/grants';
import { clientIdOf, oauthError, oauthJson, oauthPreflight, readForm } from '@/lib/mcp-server/oauth/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The token endpoint (RFC 6749 §3.2): authorization_code and refresh_token grants, public clients. */
export async function POST(request: Request): Promise<Response> {
  const form = await readForm(request);
  if (!form) return oauthError(400, 'invalid_request', 'Expected an application/x-www-form-urlencoded body');

  const client = clientIdOf(request, form);
  if ('error' in client) return oauthError(401, 'invalid_client', client.error);
  const { clientId } = client;

  const resource = form.get('resource');
  if (resource && resource.replace(/\/+$/, '') !== oauthUrlsFor(request).resource) {
    return oauthError(400, 'invalid_target', 'Unknown resource');
  }

  try {
    switch (form.get('grant_type')) {
      case 'authorization_code': {
        // A refresh is bound to the grant's stored client hash and needs no
        // signature check (grants outlive an AUTH_SECRET rotation); a code
        // exchange needs the registration, for its default redirect URI.
        const registration = verifyClientId(clientId);
        if (!registration) return oauthError(401, 'invalid_client', 'Unknown client_id. Register the client again.');
        return oauthJson(
          await exchangeAuthorizationCode({
            code: form.get('code'),
            clientId,
            // Optional here only when it was at /oauth/authorize: one registered URI.
            redirectUri: form.get('redirect_uri') ?? (registration.redirectUris.length === 1 ? registration.redirectUris[0] : null),
            codeVerifier: form.get('code_verifier'),
          }),
        );
      }
      case 'refresh_token':
        return oauthJson(await refreshGrant({ refreshToken: form.get('refresh_token'), clientId }));
      default:
        return oauthError(400, 'unsupported_grant_type', 'Supported grant types: authorization_code, refresh_token');
    }
  } catch (err) {
    if (err instanceof OAuthGrantError) return oauthError(400, err.error, err.message);
    // Never the message: drizzle's quotes the statement's parameters, hashes included.
    console.error('[oauth] Token request failed:', err instanceof Error ? err.name : 'unknown');
    return oauthError(500, 'server_error', 'The token request could not be completed');
  }
}

export function OPTIONS(): Response {
  return oauthPreflight();
}
