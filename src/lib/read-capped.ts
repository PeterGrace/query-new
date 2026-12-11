/**
 * `request`'s (or a response's) body as a stream that errors once it passes
 * `limit` bytes, for a consumer that buffers it anyway (formData()): unlike
 * readCapped, nothing is collected here. `exceeded()` tells a body cut off from a malformed one.
 */
export function cappedStream(request: Pick<Request, 'body'>, limit: number): { body: ReadableStream<Uint8Array> | null; exceeded: () => boolean } {
  let size = 0;
  let over = false;
  const body =
    request.body?.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          size += chunk.byteLength;
          if (size <= limit) return controller.enqueue(chunk);
          over = true;
          controller.error(new Error(`The body is over ${limit} bytes`));
        },
      }),
    ) ?? null;
  return { body, exceeded: () => over };
}

/**
 * A request's (or response's) body, or null (and the stream cancelled) once it
 * passes `limit` bytes, so neither a false Content-Length nor a chunked body
 * without one gets more than that into memory.
 */
export async function readCapped(request: Pick<Request, 'body'>, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
