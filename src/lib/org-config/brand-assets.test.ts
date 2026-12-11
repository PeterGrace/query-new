import { describe, expect, it } from 'vitest';
import { BRAND_ASSET_MAX_BYTES, checkBrandAsset, sniffBrandAssetType } from './brand-assets';

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

/** A file of 'size' bytes starting with 'head', zero-padded. */
function file(head: number[], size = 64): Uint8Array {
  const bytes = new Uint8Array(Math.max(size, head.length));
  bytes.set(head);
  return bytes;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...ascii('IHDR')];
const WEBP = [...ascii('RIFF'), 0x24, 0, 0, 0, ...ascii('WEBPVP8 ')];
const ICO = [0, 0, 1, 0, 1, 0, 16, 16];
const svg = (text: string) => new TextEncoder().encode(text);

describe('sniffBrandAssetType', () => {
  it.each([
    ['PNG', PNG, 'image/png'],
    ['WebP (VP8)', WEBP, 'image/webp'],
    ['WebP (VP8L)', [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8L')], 'image/webp'],
    ['ICO', ICO, 'image/x-icon'],
  ] as const)('recognises %s by its bytes', (_name, head, type) => {
    expect(sniffBrandAssetType(file([...head]))).toBe(type);
  });

  it.each([
    ['a PNG signature without IHDR', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ['a RIFF that is not WebP (WAV)', [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WAVEfmt ')]],
    ['a cursor (ICO type 2)', [0, 0, 2, 0, 1, 0]],
    ['an ICO with no images', [0, 0, 1, 0, 0, 0]],
    ['JPEG', [0xff, 0xd8, 0xff, 0xe0]],
    ['GIF', ascii('GIF89a')],
  ])('rejects %s', (_name, head) => {
    expect(sniffBrandAssetType(file(head))).toBeNull();
  });

  it('rejects a truncated ICO header', () => {
    expect(sniffBrandAssetType(new Uint8Array([0, 0, 1, 0, 1, 0]))).toBeNull();
  });
});

describe('checkBrandAsset', () => {
  it('types the file by its bytes', () => {
    expect(checkBrandAsset('logo', file(PNG))).toEqual({ ok: true, contentType: 'image/png' });
    expect(checkBrandAsset('favicon', file(ICO))).toEqual({ ok: true, contentType: 'image/x-icon' });
  });

  it.each([
    ['logo', 256 * 1024],
    ['favicon', 64 * 1024],
  ] as const)('caps the %s at %i bytes', (kind, max) => {
    expect(BRAND_ASSET_MAX_BYTES[kind]).toBe(max);
    expect(checkBrandAsset(kind, file(PNG, max)).ok).toBe(true);
    expect(checkBrandAsset(kind, file(PNG, max + 1))).toMatchObject({ ok: false, status: 413 });
  });

  it('refuses an empty file', () => {
    expect(checkBrandAsset('logo', new Uint8Array())).toMatchObject({ ok: false, status: 400 });
  });

  it.each([
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    '<?xml version="1.0"?><svg/>',
    '\uFEFF  \n<svg/>',
    '<!DOCTYPE html><html></html>',
  ])('refuses SVG and other markup rather than sanitising it: %s', (text) => {
    const result = checkBrandAsset('logo', svg(text));
    expect(result).toMatchObject({ ok: false, status: 415 });
    expect(!result.ok && result.error).toMatch(/SVG/);
  });

  it('refuses markup even when it is named and typed as a PNG upstream', () => {
    // Only the bytes count: a PNG signature later in the file doesn't help.
    expect(checkBrandAsset('favicon', svg('<svg/>' + String.fromCharCode(...PNG)))).toMatchObject({ ok: false, status: 415 });
  });

  it('refuses other types', () => {
    expect(checkBrandAsset('logo', file([0xff, 0xd8, 0xff]))).toMatchObject({ ok: false, status: 415, error: expect.stringMatching(/PNG, WebP or ICO/) });
  });
});
