import { describe, expect, it } from 'vitest';
import { chatPayloadSchema, MAX_CHAT_BODY_BYTES, MAX_CHAT_MESSAGE_LENGTH } from './request-limits';

const image = (bytes: number) => ({ id: 'i', mediaType: 'image/png', base64: Buffer.alloc(bytes).toString('base64') });
const pdf = (bytes: number) => ({ id: 'f', name: 'a.pdf', mediaType: 'application/pdf', encoding: 'base64', content: Buffer.alloc(bytes).toString('base64') });
const text = (content: string) => ({ id: 'f', name: 'a.txt', mediaType: 'text/plain', encoding: 'text', content });
const accepts = (fields: object) => chatPayloadSchema.safeParse({ message: 'hi', ...fields }).success;

describe('chat payload limits', () => {
  it('accepts the message boundary and attachment-only messages', () => {
    expect(accepts({ message: 'x'.repeat(MAX_CHAT_MESSAGE_LENGTH) })).toBe(true);
    expect(accepts({ message: '', images: [image(1)] })).toBe(true);
  });
  it('accepts five images at the client limit, rejects one byte over', () => {
    const atLimit = image(5 * 1024 * 1024);
    expect(accepts({ images: Array(5).fill(atLimit) })).toBe(true);
    expect(accepts({ images: [image(5 * 1024 * 1024 + 1)] })).toBe(false);
  });
  it('accepts five PDFs at the client limit, rejects one byte over', () => {
    const atLimit = pdf(20 * 1024 * 1024);
    expect(accepts({ files: Array(5).fill(atLimit) })).toBe(true);
    expect(accepts({ files: [pdf(20 * 1024 * 1024 + 1)] })).toBe(false);
  });
  it('bounds text by UTF-8 bytes, not code units', () => {
    expect(accepts({ files: [text('x'.repeat(5 * 1024 * 1024))] })).toBe(true);
    expect(accepts({ files: [text('é'.repeat(3 * 1024 * 1024))] })).toBe(false);
    expect(accepts({ files: [text('x'.repeat(5 * 1024 * 1024 + 1))] })).toBe(false);
  });
  it('allows worst-case JSON escaping and base64 expansion within the stream cap', () => {
    const imageBytes = 5 * Math.ceil(5 * 1024 * 1024 / 3) * 4;
    const fileBytes = 5 * Math.max(6 * 5 * 1024 * 1024, Math.ceil(20 * 1024 * 1024 / 3) * 4);
    expect(imageBytes + fileBytes + 6 * MAX_CHAT_MESSAGE_LENGTH + 100_000).toBeLessThan(MAX_CHAT_BODY_BYTES);
  });
  it('refuses malformed base64, mismatched encodings and unbounded metadata', () => {
    expect(accepts({ images: [{ ...image(1), base64: '!!!!' }] })).toBe(false);
    expect(accepts({ images: [{ ...image(1), base64: 'YQ=!' }] })).toBe(false);
    expect(accepts({ images: [{ ...image(1), base64: 'YQ==' + '====' }] })).toBe(false);
    expect(accepts({ files: [{ ...pdf(1), encoding: 'text' }] })).toBe(false);
    expect(accepts({ files: [{ ...text(''), name: 'x'.repeat(1025) }] })).toBe(false);
  });
});
