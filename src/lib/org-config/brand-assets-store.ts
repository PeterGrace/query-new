import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { brandAssets } from '@/lib/db/schema';
import type { BrandAssetKind } from './brand-asset-ref';
import type { BrandAssetContentType } from './brand-assets';

// Server-only: app.brand_assets, the uploaded logo and favicon. Append-only;
// the newest row of a kind in an org is the one served. Bytes are checked by
// checkBrandAsset (./brand-assets) before they get here.

export interface BrandAssetInfo {
  kind: BrandAssetKind;
  contentType: BrandAssetContentType;
  sha256: string;
  byteSize: number;
  createdBy: string | null;
  createdAt: Date;
}

export interface BrandAsset {
  contentType: BrandAssetContentType;
  sha256: string;
  content: Buffer;
}

export async function saveBrandAsset(orgId: string, input: {
  kind: BrandAssetKind;
  content: Uint8Array;
  contentType: BrandAssetContentType;
  actor: string;
}): Promise<BrandAssetInfo> {
  const content = Buffer.from(input.content);
  const sha256 = createHash('sha256').update(content).digest('hex');
  const [row] = await db
    .insert(brandAssets)
    .values({ orgId, kind: input.kind, content, contentType: input.contentType, sha256, createdBy: input.actor })
    .returning({ createdAt: brandAssets.createdAt });
  return {
    kind: input.kind,
    contentType: input.contentType,
    sha256,
    byteSize: content.byteLength,
    createdBy: input.actor,
    createdAt: row.createdAt,
  };
}

/** The org's newest `kind` asset with its bytes, or null when none was uploaded. */
export async function getLatestBrandAsset(orgId: string, kind: BrandAssetKind): Promise<BrandAsset | null> {
  const [row] = await db
    .select({ contentType: brandAssets.contentType, sha256: brandAssets.sha256, content: brandAssets.content })
    .from(brandAssets)
    .where(and(eq(brandAssets.orgId, orgId), eq(brandAssets.kind, kind)))
    .orderBy(desc(brandAssets.createdAt))
    .limit(1);
  return row ? { ...row, contentType: row.contentType as BrandAssetContentType } : null;
}

/** The org's newest asset of each kind, without the bytes. */
export async function getLatestBrandAssetInfo(orgId: string): Promise<Partial<Record<BrandAssetKind, BrandAssetInfo>>> {
  const rows = await db
    .selectDistinctOn([brandAssets.kind], {
      kind: brandAssets.kind,
      contentType: brandAssets.contentType,
      sha256: brandAssets.sha256,
      byteSize: sql<number>`octet_length(${brandAssets.content})`.mapWith(Number),
      createdBy: brandAssets.createdBy,
      createdAt: brandAssets.createdAt,
    })
    .from(brandAssets)
    .where(eq(brandAssets.orgId, orgId))
    .orderBy(brandAssets.kind, desc(brandAssets.createdAt));
  return Object.fromEntries(
    rows.map((row) => [row.kind, { ...row, kind: row.kind as BrandAssetKind, contentType: row.contentType as BrandAssetContentType }]),
  );
}
