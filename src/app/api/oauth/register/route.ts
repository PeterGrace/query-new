import { ClientMetadataError, issueClientId, validateClientMetadata } from '@/lib/mcp-server/oauth/clients';
import { oauthError, oauthJson, oauthPreflight, readJson } from '@/lib/mcp-server/oauth/http';

export const dynamic = 'force-dynamic';

/**
 * Dynamic client registration (RFC 7591). Public and stateless: the client_id
 * returned is the signed registration (src/lib/mcp-server/oauth/clients.ts),
 * so this writes nothing anywhere.
 */
export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  if (body === undefined) return oauthError(400, 'invalid_client_metadata', 'Expected a JSON body of client metadata');

  let client;
  try {
    client = validateClientMetadata(body);
  } catch (err) {
    if (err instanceof ClientMetadataError) return oauthError(400, err.error, err.message);
    throw err;
  }

  const issuedAt = Date.now();
  return oauthJson(
    {
      client_id: issueClientId(client, issuedAt),
      client_id_issued_at: Math.floor(issuedAt / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    201,
  );
}

export function OPTIONS(): Response {
  return oauthPreflight();
}
