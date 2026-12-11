import { APIConnectionError, APIConnectionTimeoutError } from '@anthropic-ai/sdk';

export interface InferenceErrorMeta {
  statusCode: number | null;
  errorType: string | null;
  requestId: string | null;
  message: string;
}

const MAX_MESSAGE_LENGTH = 500;
const MAX_LABEL_LENGTH = 200;

/**
 * Pull what we log out of whatever a provider throws: an Anthropic SDK
 * APIError (status, `type`, requestID, JSON body), a Bedrock response
 * (x-amzn-* headers), or a connection error (text down the `cause` chain).
 * zidane's hook payload never carries the request id for SDK errors, so this
 * is the only source of it.
 *
 * /usage shows this message to every signed-in user, so only its first line is
 * kept (a provider or library error could echo input on later lines; CR counts
 * as a line break) and NUL is stripped (Postgres text rejects NUL).
 */
export function extractInferenceErrorMeta(err: unknown): InferenceErrorMeta {
  const e = (err && typeof err === 'object' ? err : {}) as Record<string, unknown>;
  const ownMessage = typeof e.message === 'string' ? e.message : typeof err === 'string' ? err : null;
  // The SDK's own message is `${status} ${JSON.stringify(body)}`; the body's message reads better.
  const body = e.error as { error?: { message?: unknown }; message?: unknown } | undefined;
  const bodyMessage =
    typeof body?.error?.message === 'string' ? body.error.message : typeof body?.message === 'string' ? body.message : null;
  const causes = causeList(e.cause);
  const causeText = causes.length ? firstLine(causes.map(describe).join(': ')) : null;

  let message = firstLine(bodyMessage ?? ownMessage ?? (err == null ? 'Unknown error' : safeString(err)));
  if (causeText && !message.includes(causeText)) message = `${message} (${causeText})`;

  const statusCode = typeof e.status === 'number' ? e.status : null;
  const sdkType = typeof e.type === 'string' ? e.type : null;
  const amznType = header(e.headers, 'x-amzn-errortype')?.split(':')[0] ?? null;
  // Class names can be mangled by the production bundle, so label by instanceof / status / name.
  const fallbackType =
    err instanceof APIConnectionTimeoutError
      ? 'connection_timeout'
      : err instanceof APIConnectionError
        ? 'connection_error'
        : statusCode != null
          ? `http_${statusCode}`
          : err instanceof Error && typeof err.name === 'string' && err.name !== 'Error'
            ? err.name
            : (causes.map(codeOf).find(Boolean) ?? null);
  const requestId =
    (typeof e.requestID === 'string' && e.requestID ? e.requestID : null) ??
    header(e.headers, 'request-id') ??
    header(e.headers, 'x-amzn-requestid');

  return {
    statusCode,
    errorType: (sdkType ?? amznType ?? fallbackType)?.slice(0, MAX_LABEL_LENGTH) ?? null,
    requestId: requestId?.slice(0, MAX_LABEL_LENGTH) ?? null,
    message: message.slice(0, MAX_MESSAGE_LENGTH),
  };
}

/**
 * Up to 3 levels of `cause`. The SDK wraps a mid-stream socket drop as a plain
 * AnthropicError with the original on `cause` (@anthropic-ai/sdk/lib/MessageStream.js:51-55),
 * so the first `code` down the chain (e.g. UND_ERR_SOCKET) is its only label.
 */
function causeList(cause: unknown): Error[] {
  const out: Error[] = [];
  for (let c = cause; c instanceof Error && out.length < 3; c = c.cause) out.push(c);
  return out;
}

function codeOf(c: Error): string | null {
  const code = (c as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/** "UND_ERR_SOCKET other side closed" for an error with a code, else its message. */
const describe = (c: Error) => (codeOf(c) ? `${codeOf(c)} ${c.message}` : c.message);

/** First non-empty line; \r, \r\n and \n all end a line; NUL stripped. */
function firstLine(text: string): string {
  return (
    text
      .replace(/\u0000/g, '')
      .split(/\r\n|\r|\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? 'Unknown error'
  );
}

/** String(err) throws on null-prototype objects; keep the row instead. */
function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return 'Unknown error';
  }
}

function header(headers: unknown, name: string): string | null {
  if (!headers || typeof headers !== 'object') return null;
  const h = headers as { get?: (k: string) => string | null } & Record<string, unknown>;
  const value = typeof h.get === 'function' ? h.get(name) : h[name];
  return typeof value === 'string' && value ? value : null;
}
