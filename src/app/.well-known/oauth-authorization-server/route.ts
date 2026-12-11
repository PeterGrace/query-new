import { oauthUrlsFor } from '@/lib/mcp-server/oauth/config';
import { OAUTH_CORS_HEADERS, oauthPreflight } from '@/lib/mcp-server/oauth/http';

export const dynamic = 'force-dynamic';

/** Authorization server metadata (RFC 8414) for the MCP server's OAuth (src/lib/mcp-server/oauth/). */
export async function GET(request: Request): Promise<Response> {
  const urls = oauthUrlsFor(request);
  return Response.json(
    {
      issuer: urls.issuer,
      authorization_endpoint: urls.authorizationEndpoint,
      token_endpoint: urls.tokenEndpoint,
      registration_endpoint: urls.registrationEndpoint,
      revocation_endpoint: urls.revocationEndpoint,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      // Public clients only: a desktop or mobile app cannot keep a secret.
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      authorization_response_iss_parameter_supported: true,
    },
    { headers: { 'Cache-Control': 'public, max-age=300', ...OAUTH_CORS_HEADERS } },
  );
}

export function OPTIONS(): Response {
  return oauthPreflight();
}
