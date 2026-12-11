/**
 * Response and body helpers for the OAuth endpoints. They are called by MCP
 * clients, some of them from a browser (an inspector, a web IDE), and carry
 * no cookies, so they answer any origin: nothing they return is readable only
 * because of ambient credentials.
 */
export const OAUTH_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version',
  'Access-Control-Max-Age': '86400',
};

/** Bodies here are a few hundred bytes; anything far past that is not a client. */
const MAX_BODY_BYTES = 16 * 1024;

export function oauthJson(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    // Token responses must not be cached (RFC 6749 §5.1); nothing here should be.
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Pragma: 'no-cache', ...OAUTH_CORS_HEADERS, ...headers },
  });
}

/** RFC 6749 §5.2's error body. `description` is shown to developers: no secrets, no internals. */
export function oauthError(status: number, error: string, description: string): Response {
  return oauthJson({ error, error_description: description }, status);
}

export function oauthPreflight(): Response {
  return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}

/** The body as UTF-8, or null past MAX_BODY_BYTES: read in chunks, so a chunked body without Content-Length is cut off too. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? '0') > MAX_BODY_BYTES) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** An application/x-www-form-urlencoded body (the token and revocation endpoints), or null. */
export async function readForm(request: Request): Promise<URLSearchParams | null> {
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/x-www-form-urlencoded')) return null;
  const text = await readBody(request);
  return text === null ? null : new URLSearchParams(text);
}

/** A JSON body (client registration), or undefined when it is missing, too large or not JSON. */
export async function readJson(request: Request): Promise<unknown> {
  const text = await readBody(request);
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The client_id of a request: the form's, or the user part of HTTP Basic,
 * which some public clients send with an empty secret (RFC 6749 §2.3.1).
 */
export function clientIdOf(request: Request, form: URLSearchParams): { clientId: string } | { error: string } {
  const fromForm = form.get('client_id');
  const fromBasic = basicClientId(request);
  if (fromForm && fromBasic && fromForm !== fromBasic) return { error: 'The client_id in the body and the Authorization header disagree' };
  const clientId = fromForm || fromBasic;
  return clientId ? { clientId } : { error: 'client_id is required' };
}

function basicClientId(request: Request): string | null {
  const match = /^Basic\s+(.+)$/i.exec(request.headers.get('authorization')?.trim() ?? '');
  if (!match) return null;
  try {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8');
    const colon = decoded.indexOf(':');
    const user = colon < 0 ? decoded : decoded.slice(0, colon);
    return user ? decodeURIComponent(user) : null;
  } catch {
    return null;
  }
}
