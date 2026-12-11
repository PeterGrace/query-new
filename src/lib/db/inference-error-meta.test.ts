import { describe, expect, it } from 'vitest';
import { AnthropicError, APIConnectionError, APIConnectionTimeoutError, APIError } from '@anthropic-ai/sdk';
import { extractInferenceErrorMeta } from './inference-error-meta';

describe('extractInferenceErrorMeta', () => {
  it('reads a real SDK 529 overloaded error, preferring the body message', () => {
    const err = APIError.generate(
      529,
      { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
      undefined,
      new Headers({ 'request-id': 'req_abc' }),
    );
    expect(extractInferenceErrorMeta(err)).toEqual({
      statusCode: 529,
      errorType: 'overloaded_error',
      requestId: 'req_abc',
      message: 'Overloaded',
    });
  });

  it('reads a real SDK 429 with Bedrock headers and an untyped body', () => {
    const err = APIError.generate(
      429,
      { message: 'Too many requests, please wait before trying again.' },
      undefined,
      new Headers({ 'x-amzn-requestid': 'aws-123', 'x-amzn-errortype': 'ThrottlingException:http://internal' }),
    );
    expect(extractInferenceErrorMeta(err)).toEqual({
      statusCode: 429,
      errorType: 'ThrottlingException',
      requestId: 'aws-123',
      message: 'Too many requests, please wait before trying again.',
    });
  });

  it('prefers the SDK error type over the Bedrock header when both are present', () => {
    const err = APIError.generate(
      529,
      { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
      undefined,
      new Headers({ 'x-amzn-errortype': 'ServiceUnavailableException' }),
    );
    expect(extractInferenceErrorMeta(err).errorType).toBe('overloaded_error');
  });

  it('walks the cause chain of a connection error', () => {
    const socket = Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' });
    const err = new APIConnectionError({
      message: 'Connection error.',
      cause: new TypeError('fetch failed', { cause: socket }),
    });
    expect(extractInferenceErrorMeta(err)).toEqual({
      statusCode: null,
      errorType: 'connection_error',
      requestId: null,
      message: 'Connection error. (fetch failed: UND_ERR_SOCKET other side closed)',
    });
  });

  it('labels untyped errors: timeout, bodiless 5xx, named Error', () => {
    expect(extractInferenceErrorMeta(new APIConnectionTimeoutError()).errorType).toBe('connection_timeout');
    const bodiless = APIError.generate(503, undefined, 'Service Unavailable', new Headers());
    expect(extractInferenceErrorMeta(bodiless)).toMatchObject({ statusCode: 503, errorType: 'http_503' });
    const watchdog = Object.assign(new Error('provider first response timed out'), { name: 'OperationTimeoutError' });
    expect(extractInferenceErrorMeta(watchdog).errorType).toBe('OperationTimeoutError');
  });

  it('labels a mid-stream socket drop by its cause code', () => {
    // The SDK wraps non-SDK stream errors as a plain AnthropicError with the original on `cause`.
    const socket = Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' });
    const err = new AnthropicError('terminated');
    (err as Error).cause = new TypeError('terminated', { cause: socket });
    expect(extractInferenceErrorMeta(err)).toMatchObject({ errorType: 'UND_ERR_SOCKET' });
  });

  it('keeps only the first non-empty line, without CR or NUL', () => {
    expect(extractInferenceErrorMeta(new Error('\nFailed query: select 1\r\nparams: secret')).message).toBe(
      'Failed query: select 1',
    );
    expect(extractInferenceErrorMeta(new Error('bad\u0000byte')).message).toBe('badbyte');
    // A bare CR is a line break too, not a character to delete.
    expect(extractInferenceErrorMeta(new Error('Provider error\rprompt: secret')).message).toBe('Provider error');
    // The appended cause is trimmed to its first line as well.
    const withCause = new APIConnectionError({ message: 'Connection error.', cause: new Error('refused\nsecret') });
    expect(extractInferenceErrorMeta(withCause).message).toBe('Connection error. (refused)');
  });

  it('caps provider-supplied labels at 200 chars', () => {
    const err = APIError.generate(
      400,
      { type: 'error', error: { type: 'x'.repeat(5000), message: 'm' } },
      undefined,
      new Headers({ 'request-id': 'r'.repeat(5000) }),
    );
    const meta = extractInferenceErrorMeta(err);
    expect(meta.errorType).toHaveLength(200);
    expect(meta.requestId).toHaveLength(200);
  });

  it('keeps the row for a null-prototype error', () => {
    expect(extractInferenceErrorMeta(Object.create(null)).message).toBe('Unknown error');
  });

  it('handles plain values and truncates to 500 chars', () => {
    expect(extractInferenceErrorMeta(new Error('socket hang up'))).toEqual({
      statusCode: null,
      errorType: null,
      requestId: null,
      message: 'socket hang up',
    });
    expect(extractInferenceErrorMeta('boom').message).toBe('boom');
    expect(extractInferenceErrorMeta(undefined).message).toBe('Unknown error');
    expect(extractInferenceErrorMeta({ message: 'plain object' }).message).toBe('plain object');
    expect(extractInferenceErrorMeta(new Error('x'.repeat(2000))).message).toHaveLength(500);
  });
});
