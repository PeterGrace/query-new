import { oauthUrlsFor } from '@/lib/mcp-server/oauth/config';
import { OAUTH_CORS_HEADERS, oauthPreflight } from '@/lib/mcp-server/oauth/http';

export const dynamic = 'force-dynamic';

/**
 * Protected resource metadata (RFC 9728) for /mcp: where an MCP client learns
 * which authorization server to sign in with. /mcp's 401 points here
 * (`resource_metadata`); clients that ignore that try the path-suffixed URL
 * (/.well-known/oauth-protected-resource/mcp) and then the bare one, so both
 * answer.
 */
export async function GET(request: Request, { params }: { params: Promise<{ resource?: string[] }> }): Promise<Response> {
  const { resource } = await params;
  const suffix = resource?.join('/') ?? '';
  if (suffix !== '' && suffix !== 'mcp') return new Response('Not found', { status: 404, headers: OAUTH_CORS_HEADERS });

  const urls = oauthUrlsFor(request);
  return Response.json(
    {
      resource: urls.resource,
      authorization_servers: [urls.issuer],
      bearer_methods_supported: ['header'],
    },
    { headers: { 'Cache-Control': 'public, max-age=300', ...OAUTH_CORS_HEADERS } },
  );
}

export function OPTIONS(): Response {
  return oauthPreflight();
}
