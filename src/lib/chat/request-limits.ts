import { z } from 'zod';

// Limits match InputArea: message length, five 5MiB images, five files (5MiB text or 20MiB PDF).
export const MAX_CHAT_MESSAGE_LENGTH = 100_000;
// Includes base64 expansion and worst-case JSON escaping of five text files.
export const MAX_CHAT_BODY_BYTES = 200 * 1024 * 1024;

function base64Within(bytes: number) {
  return z.string().max(Math.ceil(bytes / 3) * 4).refine((value) => {
    const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
    return value.length % 4 === 0 && !/[^A-Za-z0-9+/]/.test(value.slice(0, value.length - padding))
      && value.length / 4 * 3 - padding <= bytes;
  }, 'Invalid or oversized base64 attachment');
}

const attachment = { id: z.string().max(128), name: z.string().max(1024) };

export const chatPayloadSchema = z.object({
  message: z.string().max(MAX_CHAT_MESSAGE_LENGTH),
  images: z.array(z.object({
    ...attachment,
    name: attachment.name.optional(),
    mediaType: z.enum(['image/jpeg', 'image/png', 'image/gif', 'image/webp']),
    base64: base64Within(5 * 1024 * 1024),
  })).max(5).optional(),
  files: z.array(z.union([
    z.object({ ...attachment, mediaType: z.literal('application/pdf'), encoding: z.literal('base64'), content: base64Within(20 * 1024 * 1024) }),
    z.object({
      ...attachment, mediaType: z.enum(['text/plain', 'text/csv']), encoding: z.literal('text'),
      content: z.string().max(5 * 1024 * 1024).refine((value) => Buffer.byteLength(value, 'utf8') <= 5 * 1024 * 1024, 'Text attachment exceeds 5MiB'),
    }),
  ])).max(5).optional(),
}).passthrough();
