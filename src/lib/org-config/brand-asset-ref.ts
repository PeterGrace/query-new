// The images an admin can upload in Settings → Admin → Branding, and the value
// branding.logoUrl / branding.faviconUrl take to use the uploaded one. Its own
// module, without imports, so ./schema.ts (loaded under plain Node by
// scripts/gen-org-config-docs.mjs) and the client-side ./branding.ts share it.

export const BRAND_ASSET_KINDS = ['logo', 'favicon'] as const;
export type BrandAssetKind = (typeof BRAND_ASSET_KINDS)[number];

/** The config value naming the latest uploaded asset of `kind`: "asset:logo". */
export function brandAssetRef<K extends BrandAssetKind>(kind: K): `asset:${K}` {
  return `asset:${kind}`;
}

export function isBrandAssetKind(value: string): value is BrandAssetKind {
  return (BRAND_ASSET_KINDS as readonly string[]).includes(value);
}
