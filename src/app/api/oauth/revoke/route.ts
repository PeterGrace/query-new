import { revokeOAuthToken } from '@/lib/mcp-server/oauth/grants';
import { clientIdOf, oauthError, oauthPreflight, readForm, OAUTH_CORS_HEADERS } from '@/lib/mcp-server/oauth/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Token revocation (RFC 7009): a client signing out ends its grant. */
export async function POST(request: Request): Promise<Response> {
  const form = await readForm(request);
  if (!form) return oauthError(400, 'invalid_request', 'Expected an application/x-www-form-urlencoded body');

  // Matched against the grant's stored client hash, like a refresh: no signature check needed.
  const client = clientIdOf(request, form);
  if ('error' in client) return oauthError(401, 'invalid_client', client.error);
  const { clientId } = client;

  const token = form.get('token');
  if (!token) return oauthError(400, 'invalid_request', 'token is required');

  try {
    await revokeOAuthToken(token, clientId);
  } catch (err) {
    console.error('[oauth] Revocation failed:', err instanceof Error ? err.name : 'unknown');
    return oauthError(503, 'temporarily_unavailable', 'Try the revocation again');
  }
  // 200 whether or not the token was known (RFC 7009 §2.2).
  return new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store', ...OAUTH_CORS_HEADERS } });
}

export function OPTIONS(): Response {
  return oauthPreflight();
}
