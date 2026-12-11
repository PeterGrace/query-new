import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { paperAssets, PAPER_ASSET_CONTENT_TYPES } from '@/lib/db/schema';

import { PAPER_ASSET_MAX_BYTES, PAPER_ASSETS_MAX_BYTES } from './asset-limits';
import { isUuid } from './ids';

export { PAPER_ASSET_MAX_BYTES, PAPER_ASSETS_MAX_BYTES };

export class PaperAssetsFullError extends Error {
  constructor() {
    super(`This paper's images have reached their ${PAPER_ASSETS_MAX_BYTES / 1024 / 1024} MB limit, so the image was not saved. Add it to a new paper instead.`);
    this.name = 'PaperAssetsFullError';
  }
}

export type PaperAssetContentType = (typeof PAPER_ASSET_CONTENT_TYPES)[number];

/**
 * The image type from the file's first bytes; the declared type is never
 * trusted. SVG is not accepted: it can carry script.
 */
export function sniffImageType(bytes: Uint8Array): PaperAssetContentType | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

export type AssetCheck = { ok: true; contentType: PaperAssetContentType } | { ok: false; status: number; error: string };

export function checkPaperAsset(bytes: Uint8Array): AssetCheck {
  if (bytes.length === 0) return { ok: false, status: 400, error: 'The image is empty' };
  if (bytes.length > PAPER_ASSET_MAX_BYTES) return { ok: false, status: 413, error: `Images must be ${PAPER_ASSET_MAX_BYTES / 1024 / 1024} MB or smaller` };
  const contentType = sniffImageType(bytes);
  if (!contentType) return { ok: false, status: 415, error: 'Only PNG, JPEG, GIF and WebP images can be added' };
  return { ok: true, contentType };
}

export async function savePaperAsset(input: {
  paperId: string;
  orgId: string;
  content: Uint8Array;
  contentType: PaperAssetContentType;
  source: 'upload' | 'agent';
  createdBy?: string | null;
}): Promise<{ id: string; contentType: string; bytes: number }> {
  const content = Buffer.from(input.content);
  return db.transaction(async (tx) => {
    // Serializes one paper's saves, so two can't both fit under the cap on the same sum.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`query-new:paper-assets:${input.paperId}`}))`);
    const [used] = await tx
      .select({ bytes: sql<string>`coalesce(sum(${paperAssets.bytes}), 0)` })
      .from(paperAssets)
      .where(and(eq(paperAssets.paperId, input.paperId), eq(paperAssets.orgId, input.orgId)));
    if (Number(used?.bytes ?? 0) + content.length > PAPER_ASSETS_MAX_BYTES) throw new PaperAssetsFullError();
    const [row] = await tx
      .insert(paperAssets)
      .values({
        paperId: input.paperId,
        orgId: input.orgId,
        content,
        contentType: input.contentType,
        sha256: createHash('sha256').update(content).digest('hex'),
        bytes: content.length,
        source: input.source,
        createdBy: input.createdBy ?? null,
      })
      .returning({ id: paperAssets.id, contentType: paperAssets.contentType, bytes: paperAssets.bytes });
    return row;
  });
}

/** What a paper's images take, in all: what a duplicate may copy. */
export async function paperAssetBytes(paperId: string, orgId: string): Promise<number> {
  const [used] = await db
    .select({ bytes: sql<string>`coalesce(sum(${paperAssets.bytes}), 0)` })
    .from(paperAssets)
    .where(and(eq(paperAssets.paperId, paperId), eq(paperAssets.orgId, orgId)));
  return Number(used?.bytes ?? 0);
}

export async function readPaperAsset(paperId: string, orgId: string, assetId: string) {
  if (!isUuid(assetId)) return null;
  const [row] = await db
    .select({ content: paperAssets.content, contentType: paperAssets.contentType, sha256: paperAssets.sha256 })
    .from(paperAssets)
    .where(and(eq(paperAssets.id, assetId), eq(paperAssets.paperId, paperId), eq(paperAssets.orgId, orgId)));
  return row ?? null;
}
