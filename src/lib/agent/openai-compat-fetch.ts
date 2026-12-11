import type Anthropic from '@anthropic-ai/sdk';
import type { ClassifiedError } from 'zidane';
import type { FetchLike } from '@/lib/net/guarded-fetch';
import { firstPartyLlmProvider } from '@/lib/org-config/schema';

/**
 * A `fetch` for `@anthropic-ai/sdk` that serves `POST /v1/messages` from an
 * OpenAI-compatible `POST <baseURL>/chat/completions`, for the `openai`
 * provider's auxiliary calls (classifier, memory, research, judges, Slack
 * summaries, the LLM Test button). Those calls keep using `client.messages.create`
 * and the SDK's error classes, retries and timeouts unchanged; only the wire
 * format differs.
 *
 * Covers what those calls send: text-only `system` and `messages`, `max_tokens`
 * (as `max_completion_tokens` on OpenAI's own API, see {@link maxTokensFieldFor}),
 * `temperature`, `top_p`, `stop_sequences`. `thinking`, `output_config`,
 * `metadata`, `top_k` and `service_tier` have no Chat Completions counterpart
 * and are dropped (structured outputs are off on openai, see
 * provider-config.ts, so callers already use the prompt-driven JSON path).
 * Tools, images, documents and streaming are refused with a 400, so a new
 * caller that needs them fails loudly instead of silently losing content.
 *
 * Error responses pass through with their status and headers (`retry-after`),
 * so the SDK raises the same error classes and retries the same statuses.
 */

type MessageCreateBody = Anthropic.MessageCreateParams;

interface CompletionError {
  code?: number | string;
  message?: string;
}

interface ChatCompletion {
  id?: string;
  model?: string;
  error?: CompletionError;
  choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string | null; error?: CompletionError }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } | null };
}

/** The SDK's `fetch` option shape. */
export type SdkFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

class UnsupportedRequestError extends Error {}

function errorResponse(status: number, message: string, type = 'invalid_request_error', headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify({ type: 'error', error: { type, message } }), {
    status,
    headers: { ...Object.fromEntries(new Headers(headers)), 'content-type': 'application/json' },
  });
}

function textOf(content: string | readonly { type: string; text?: string }[], where: string): string {
  if (typeof content === 'string') return content;
  return content
    .map((block) => {
      if (block.type !== 'text') {
        throw new UnsupportedRequestError(`${where}: "${block.type}" content isn't supported on the openai provider (text only).`);
      }
      return block.text ?? '';
    })
    .join('');
}

/** The Chat Completions field that carries the output cap. */
export type MaxTokensField = 'max_tokens' | 'max_completion_tokens';

/**
 * The output-cap field `baseURL` takes. OpenAI's own API has deprecated
 * `max_tokens`, and its reasoning models (o-series, GPT-5 and later) reject it
 * with a 400 ("Use 'max_completion_tokens' instead"), while every model there
 * takes `max_completion_tokens`. Other OpenAI-compatible servers (vLLM, Ollama,
 * LiteLLM, OpenRouter) are not all known to take the newer field, so they keep
 * `max_tokens`.
 */
export function maxTokensFieldFor(baseURL: string): MaxTokensField {
  return firstPartyLlmProvider(baseURL) === 'openai' ? 'max_completion_tokens' : 'max_tokens';
}

/** The Chat Completions request for a Messages request body. Exported for the request-shape test. */
export function toChatCompletionsRequest(body: MessageCreateBody, maxTokensField: MaxTokensField = 'max_tokens'): Record<string, unknown> {
  if (body.stream) throw new UnsupportedRequestError('Streaming isn\'t supported on the openai provider\'s helper client.');
  if (body.tools?.length) throw new UnsupportedRequestError('Tools aren\'t supported on the openai provider\'s helper client.');

  const messages: { role: string; content: string }[] = [];
  if (body.system !== undefined) {
    const system = textOf(body.system, 'system');
    if (system) messages.push({ role: 'system', content: system });
  }
  for (const [i, m] of body.messages.entries()) {
    messages.push({ role: m.role, content: textOf(m.content as string | { type: string; text?: string }[], `messages[${i}]`) });
  }

  return {
    model: body.model,
    messages,
    [maxTokensField]: body.max_tokens,
    ...(body.temperature !== undefined && { temperature: body.temperature }),
    ...(body.top_p !== undefined && { top_p: body.top_p }),
    ...(body.stop_sequences?.length && { stop: body.stop_sequences }),
  };
}

function stopReason(finish: string | null | undefined, refused: boolean): Anthropic.StopReason {
  if (refused) return 'refusal';
  switch (finish) {
    case 'length':
      return 'max_tokens';
    case 'content_filter':
      return 'refusal';
    case 'tool_calls':
    case 'function_call':
      return 'tool_use';
    default:
      return 'end_turn';
  }
}

/** The Messages response for a Chat Completions response. Exported for the response-shape test. */
export function toAnthropicMessage(completion: ChatCompletion, requestedModel: string): Anthropic.Message {
  const choice = completion.choices?.[0];
  const text = choice?.message?.content ?? '';
  const refused = Boolean(choice?.message?.refusal);
  const promptTokens = completion.usage?.prompt_tokens ?? 0;
  const cached = completion.usage?.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    id: completion.id ?? '',
    type: 'message',
    role: 'assistant',
    model: completion.model || requestedModel,
    content: text ? [{ type: 'text', text, citations: null }] : [],
    stop_reason: stopReason(choice?.finish_reason, refused),
    stop_sequence: null,
    // prompt_tokens includes cached tokens; Anthropic's input_tokens doesn't, as zidane maps it.
    usage: {
      input_tokens: Math.max(0, promptTokens - cached),
      output_tokens: completion.usage?.completion_tokens ?? 0,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: cached || null,
      cache_creation: null,
      inference_geo: null,
      server_tool_use: null,
      service_tier: null,
    },
  } as Anthropic.Message;
}

// The lightest reasoning effort first: helper calls size their output cap for
// the answer alone, and reasoning tokens count against it.
const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high'];

/**
 * How an endpoint takes a reasoning effort: OpenAI's own API as
 * `reasoning_effort`, OpenRouter as its normalized `reasoning: { effort }`
 * (which it translates for every model, and ignores on one without reasoning).
 * Any other compatible server gets none: its parameter is unknown.
 */
export type ReasoningDialect = 'openai' | 'openrouter';

export function reasoningDialectFor(baseURL: string): ReasoningDialect | null {
  const provider = firstPartyLlmProvider(baseURL);
  return provider === 'openai' || provider === 'openrouter' ? provider : null;
}

function withEffort(request: Record<string, unknown>, dialect: ReasoningDialect | null, effort: string | null): Record<string, unknown> {
  if (dialect === null || effort === null) return request;
  return dialect === 'openai' ? { ...request, reasoning_effort: effort } : { ...request, reasoning: { effort } };
}

/**
 * The reasoning effort each model took, by `<endpoint>|<model>`: a value, or
 * null for a model that takes none. Learnt from refusals, so each model costs
 * at most two extra requests per process.
 */
const learntEffort = new Map<string, string | null>();

/**
 * What to send instead of `current` after a 400, or undefined when the 400 is
 * about something else.
 *
 * OpenAI ("Unsupported value: 'reasoning_effort' does not support 'none' ...
 * Supported values are: 'minimal', 'low', ..."): the lightest value the error
 * lists, or null to send none, when the model takes no reasoning_effort at all
 * or the error lists nothing readable.
 *
 * OpenRouter ("Reasoning is mandatory for this endpoint and cannot be disabled",
 * verified live on anthropic/claude-opus-5.5): `low` after `none` (every model
 * whose reasoning OpenRouter controls takes it), then null.
 */
export function effortAfterRefusal(errorText: string, dialect: ReasoningDialect = 'openai', current: string | null = 'none'): string | null | undefined {
  if (dialect === 'openrouter') {
    if (!/reasoning|effort/i.test(errorText)) return undefined;
    return current === 'none' ? 'low' : null;
  }
  if (!/reasoning_effort/.test(errorText)) return undefined;
  const listed = /supported values are:?([^\n"]*)/i.exec(errorText)?.[1] ?? '';
  const supported = [...listed.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  return EFFORT_ORDER.find((e) => supported.includes(e)) ?? null;
}

/**
 * The SDK `fetch` for `baseURL` (e.g. `https://api.openai.com/v1`), sending
 * `apiKey` as a Bearer token. Only the key, content type and abort signal go
 * upstream: none of the SDK's own headers (x-api-key, anthropic-version) do.
 */
export function openAiCompatFetch(baseURL: string, apiKey: string, upstream: typeof fetch = fetch): SdkFetch {
  const endpoint = `${baseURL.replace(/\/+$/, '')}/chat/completions`;
  const maxTokensField = maxTokensFieldFor(baseURL);
  const dialect = reasoningDialectFor(baseURL);
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (init?.method !== 'POST' || !/\/v1\/messages\/?$/.test(url.pathname)) {
      return errorResponse(404, `${url.pathname} isn't supported on the openai provider (only POST /v1/messages).`);
    }
    if (typeof init.body !== 'string') return errorResponse(400, 'Expected a JSON request body.');

    let body: MessageCreateBody;
    let request: Record<string, unknown>;
    try {
      body = JSON.parse(init.body) as MessageCreateBody;
      request = toChatCompletionsRequest(body, maxTokensField);
    } catch (err) {
      if (err instanceof UnsupportedRequestError || err instanceof SyntaxError) return errorResponse(400, err.message);
      throw err;
    }

    const send = (effort: string | null) =>
      upstream(endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify(withEffort(request, dialect, effort)),
        signal: init.signal,
      });
    let res: Response;
    if (dialect !== null) {
      // Reasoning models reason by default, and these calls size max_tokens for
      // the answer alone, so ask for the lightest effort the model takes (see
      // learntEffort and effortAfterRefusal).
      const key = `${endpoint}|${body.model}`;
      let effort: string | null = learntEffort.has(key) ? learntEffort.get(key)! : 'none';
      res = await send(effort);
      while (res.status === 400 && effort !== null) {
        const next = effortAfterRefusal(await res.clone().text(), dialect, effort);
        if (next === undefined || next === effort) break;
        effort = next;
        learntEffort.set(key, effort);
        res = await send(effort);
      }
      if (res.ok && !learntEffort.has(key)) learntEffort.set(key, effort);
    } else {
      res = await send(null);
    }
    if (!res.ok) return res;

    const headers = new Headers({ 'content-type': 'application/json' });
    const requestId = res.headers.get('x-request-id');
    if (requestId) headers.set('request-id', requestId);
    const completion = (await res.json()) as ChatCompletion;
    const failed = bodyError(completion, headers);
    if (failed) return failed;
    return new Response(JSON.stringify(toAnthropicMessage(completion, body.model)), { status: 200, headers });
  };
}

/**
 * The error Response for a 200 whose body reports an error, or null. OpenRouter
 * may answer 200 with a top-level `error` and no `choices`, or a choice that
 * ended with `finish_reason: "error"` next to partial content
 * (openrouter.ai/docs/api_reference/errors-and-debugging). As a 200 it would be
 * a successful, empty or cut-short message, so the SDK's retries and the helper
 * failover would never see it. The status is the error's `code` when it is an
 * HTTP error status, else 502.
 */
function bodyError(completion: ChatCompletion, headers: Headers): Response | null {
  const error = reportedError(completion);
  if (!error) return null;
  const code = typeof error.code === 'number' ? error.code : Number(error.code);
  const status = Number.isInteger(code) && code >= 400 && code <= 599 ? code : 502;
  return errorResponse(status, `The endpoint answered 200 with an error: ${error.message || 'no message'}`, 'api_error', headers);
}

/** The error a completion or a streamed chunk reports: a top-level `error`, the choice's, or a choice that ended with `finish_reason: "error"`. */
function reportedError(completion: ChatCompletion): CompletionError | undefined {
  const choice = completion.choices?.[0];
  return completion.error ?? choice?.error ?? (choice?.finish_reason === 'error' ? {} : undefined);
}

/**
 * An error the endpoint reported inside a streamed 200 (see {@link withStreamErrors}).
 * {@link classifyStreamError} marks it retryable.
 */
export class OpenAICompatMidStreamError extends Error {
  constructor(readonly code: number | string | undefined, detail: string | undefined) {
    super(`The endpoint reported an error mid-stream: ${detail || 'no message'}`);
    this.name = 'OpenAICompatMidStreamError';
  }
}

/** The error a `data:` line of a chat-completions stream reports, or null. */
function lineError(line: string): OpenAICompatMidStreamError | null {
  if (!line.startsWith('data:')) return null;
  let chunk: unknown;
  try {
    chunk = JSON.parse(line.slice(5).trim());
  } catch {
    return null;
  }
  if (!chunk || typeof chunk !== 'object') return null;
  const error = reportedError(chunk as ChatCompletion);
  if (!error) return null;
  return typeof error === 'object' ? new OpenAICompatMidStreamError(error.code, error.message) : new OpenAICompatMidStreamError(undefined, String(error));
}

/**
 * `body` with the same bytes, except that it fails with an
 * {@link OpenAICompatMidStreamError} in place of the first line that reports an
 * error. The lines before it are still delivered; the upstream body is cancelled.
 */
function failOnErrorLine(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  // The line the chunks so far left unterminated. Already forwarded: the reader
  // only acts on a line once its newline arrives.
  let open = '';
  let failure: OpenAICompatMidStreamError | null = null;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (failure) return controller.error(failure);
        const { done, value } = await reader.read();
        if (done) return controller.close();
        // Lines are cut on the bytes, not the decoded text: 0x0A never occurs
        // inside a multi-byte UTF-8 character, so the bytes before the error line
        // can be forwarded as they came. Re-encoding the text would resend the
        // start of a character the previous read split and already forwarded.
        let from = 0;
        for (let nl = value.indexOf(0x0a); nl !== -1; nl = value.indexOf(0x0a, from)) {
          failure = lineError(`${open}${decoder.decode(value.subarray(from, nl))}`.replace(/\r$/, ''));
          open = '';
          if (failure) {
            reader.cancel().catch(() => {});
            // The bytes before the error line first; the next pull fails.
            if (from > 0) controller.enqueue(value.subarray(0, from));
            else controller.error(failure);
            return;
          }
          from = nl + 1;
        }
        open += decoder.decode(value.subarray(from), { stream: true });
        controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  );
}

/**
 * `upstream` for zidane's openaiCompat() agent runs, whose streamed answers can
 * report an error after they started: OpenRouter sends a chunk with a top-level
 * `error` and `finish_reason: "error"`, still under HTTP 200
 * (openrouter.ai/docs/api_reference/errors-and-debugging). zidane reads neither
 * (it ends the turn on whatever partial text arrived, as finish reason
 * `other`), so the body fails on that chunk instead, and zidane's stream reader
 * rethrows the error, which {@link classifyStreamError} makes a retryable one.
 * The status can't change: the 200 has already arrived.
 */
export function withStreamErrors(upstream: FetchLike): FetchLike {
  return async (input, init) => {
    const res = await upstream(input, init);
    if (!res.ok || !res.body) return res;
    return new Response(failOnErrorLine(res.body), { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

/**
 * `classify` (a provider's classifyError) that also takes an
 * {@link OpenAICompatMidStreamError} as a retryable provider error, so zidane
 * retries the turn while nothing was shown, and otherwise falls back down the
 * model chain. Retryable whatever its code: the request was accepted and
 * started streaming, so it is not one a resend fails the same way.
 */
export function classifyStreamError(classify: ((err: unknown) => ClassifiedError | null) | undefined): (err: unknown) => ClassifiedError | null {
  return (err) => {
    if (err instanceof OpenAICompatMidStreamError) {
      return { kind: 'provider_error', providerCode: err.code === undefined ? 'stream_error' : String(err.code), message: err.message, retryable: true };
    }
    return classify?.(err) ?? null;
  };
}

/**
 * `upstream` with `max_tokens` renamed to `max_completion_tokens` in each JSON
 * request body, for zidane's openaiCompat() on OpenAI's own API (see
 * {@link maxTokensFieldFor}): it always sends `max_tokens` when a cap is set,
 * as its context-compaction summaries do even when a run sets none.
 */
export function withMaxCompletionTokens(upstream: FetchLike): FetchLike {
  return (input, init) => {
    if (typeof init?.body !== 'string') return upstream(input, init);
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(init.body) as Record<string, unknown>;
    } catch {
      return upstream(input, init);
    }
    if (!body || typeof body !== 'object' || !('max_tokens' in body)) return upstream(input, init);
    const { max_tokens: maxTokens, ...rest } = body;
    return upstream(input, { ...init, body: JSON.stringify({ ...rest, max_completion_tokens: maxTokens }) });
  };
}
