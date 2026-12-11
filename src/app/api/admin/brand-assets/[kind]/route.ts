import { NextResponse } from 'next/server';
import { recordAuditEventBestEffort } from '@/lib/audit';
import { requireAdmin } from '@/lib/auth/require-admin';
import { isBrandAssetKind, type BrandAssetKind } from '@/lib/org-config/brand-asset-ref';
import { BRAND_ASSET_MAX_BYTES, checkBrandAsset } from '@/lib/org-config/brand-assets';
import { getLatestBrandAsset, saveBrandAsset } from '@/lib/org-config/brand-assets-store';
import { readCapped } from '@/lib/read-capped';

// Settings → Admin → Branding's images: POST uploads a new logo or favicon,
// GET returns the latest one for the page's preview. Admin-only, checked on
// the real session email. The copy pages use is /brand-icon (another org's at
// /brand-icon?org=<id>, to a user acting in it), and only while the branding
// config names the upload ("asset:logo"); while it does, a new upload is
// served as soon as it's stored, without a Save. The deployment's reaches
// browsers within /brand-icon's five-minute cache; another org's on next use.

type Params = { params: Promise<{ kind: string }> };

// Room for the multipart boundary and headers around the file.
const MULTIPART_OVERHEAD_BYTES = 16 * 1024;

async function kindOf({ params }: Params): Promise<BrandAssetKind | NextResponse> {
  const { kind } = await params;
  return isBrandAssetKind(kind) ? kind : NextResponse.json({ error: 'Not found' }, { status: 404 });
}

/** The latest uploaded `kind` image, for the admin's preview. */
export async function GET(_request: Request, context: Params) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;
  const kind = await kindOf(context);
  if (kind instanceof NextResponse) return kind;

  const asset = await getLatestBrandAsset(orgId, kind);
  if (!asset) return NextResponse.json({ error: `No ${kind} has been uploaded` }, { status: 404 });
  return new NextResponse(new Uint8Array(asset.content), {
    headers: {
      'Content-Type': asset.contentType,
      'Content-Length': String(asset.content.byteLength),
      ETag: `"${asset.sha256}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/**
 * Stores one image as `multipart/form-data` field `file`: a PNG, WebP or ICO
 * under the kind's size cap, typed by its bytes. SVG is refused.
 */
export async function POST(request: Request, context: Params) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;
  const kind = await kindOf(context);
  if (kind instanceof NextResponse) return kind;

  // The body is read with a cap, so neither a false Content-Length nor a
  // chunked body without one gets more than that into memory; the file
  // itself is checked below.
  const tooLarge = NextResponse.json({ error: `The ${kind} must be ${BRAND_ASSET_MAX_BYTES[kind] / 1024} KB or smaller` }, { status: 413 });
  const limit = BRAND_ASSET_MAX_BYTES[kind] + MULTIPART_OVERHEAD_BYTES;
  if (Number(request.headers.get('content-length')) > limit) return tooLarge;
  const body = await readCapped(request, limit);
  if (!body) return tooLarge;

  let form: FormData;
  try {
    form = await new Response(body, { headers: { 'Content-Type': request.headers.get('content-type') ?? '' } }).formData();
  } catch {
    return NextResponse.json({ error: 'Expected multipart form data' }, { status: 400 });
  }
  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Choose an image to upload' }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkBrandAsset(kind, bytes);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const asset = await saveBrandAsset(orgId, { kind, content: bytes, contentType: check.contentType, actor: admin.email });
  await recordAuditEventBestEffort({ orgId, actorEmail: admin.email, action: 'brand_asset.upload', target: kind, metadata: { contentType: check.contentType, bytes: bytes.length } });
  return NextResponse.json({ asset }, { status: 201 });
}
