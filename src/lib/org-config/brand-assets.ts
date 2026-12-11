import type { BrandAssetKind } from './brand-asset-ref';

// What Settings → Admin → Branding accepts as a logo or favicon. The bytes
// decide the type, never the file name or the browser's Content-Type: a
// served asset's Content-Type comes from here, with nosniff.
//
// SVG is refused rather than sanitised: it can carry script and external
// references, and /brand-icon is reachable without signing in.

export const BRAND_ASSET_MAX_BYTES: Record<BrandAssetKind, number> = {
  logo: 256 * 1024,
  favicon: 64 * 1024,
};

export const BRAND_ASSET_CONTENT_TYPES = ['image/png', 'image/webp', 'image/x-icon'] as const;
export type BrandAssetContentType = (typeof BRAND_ASSET_CONTENT_TYPES)[number];

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(bytes: Uint8Array, prefix: readonly number[], offset = 0): boolean {
  return bytes.length >= offset + prefix.length && prefix.every((b, i) => bytes[offset + i] === b);
}

function ascii(text: string): number[] {
  return [...text].map((c) => c.charCodeAt(0));
}

/** The image type the bytes start with, or null when they're none of PNG, WebP or ICO. */
export function sniffBrandAssetType(bytes: Uint8Array): BrandAssetContentType | null {
  // Signature plus the IHDR chunk header that must follow it.
  if (startsWith(bytes, PNG_SIGNATURE) && startsWith(bytes, ascii('IHDR'), 12)) return 'image/png';
  // RIFF container, "WEBP" form type, then a VP8 / VP8L / VP8X chunk.
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8) && startsWith(bytes, ascii('VP8'), 12)) {
    return 'image/webp';
  }
  // ICONDIR: reserved 0, type 1 (icon), at least one 16-byte directory entry.
  if (startsWith(bytes, [0, 0, 1, 0]) && bytes.length >= 22 && (bytes[4] | (bytes[5] << 8)) > 0) return 'image/x-icon';
  return null;
}

/** Markup (SVG, or XML/HTML claiming to be an image), by its first non-blank character. */
function looksLikeMarkup(bytes: Uint8Array): boolean {
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 256));
  return head.replace(/^\uFEFF/, '').trimStart().startsWith('<');
}

export type BrandAssetCheck =
  | { ok: true; contentType: BrandAssetContentType }
  | { ok: false; status: 400 | 413 | 415; error: string };

function kib(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`;
}

/** Whether `bytes` may be stored as the `kind` asset, and as which type. */
export function checkBrandAsset(kind: BrandAssetKind, bytes: Uint8Array): BrandAssetCheck {
  if (bytes.length === 0) return { ok: false, status: 400, error: 'The file is empty' };
  const max = BRAND_ASSET_MAX_BYTES[kind];
  if (bytes.length > max) {
    return { ok: false, status: 413, error: `The ${kind} must be ${kib(max)} or smaller (this file is ${kib(bytes.length)})` };
  }
  const contentType = sniffBrandAssetType(bytes);
  if (contentType) return { ok: true, contentType };
  if (looksLikeMarkup(bytes)) {
    return { ok: false, status: 415, error: 'SVG isn\'t accepted: it can carry scripts. Upload a PNG, WebP or ICO instead.' };
  }
  return { ok: false, status: 415, error: 'That isn\'t a PNG, WebP or ICO image.' };
}
