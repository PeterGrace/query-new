import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { recordAuditEventBestEffort } from '@/lib/audit';
import { readCapped } from '@/lib/read-capped';
import { loadOwnOrgPaper } from '@/lib/paper/access';
import { checkPaperAsset, PAPER_ASSET_MAX_BYTES, PaperAssetsFullError, savePaperAsset } from '@/lib/paper/assets';

const MULTIPART_OVERHEAD_BYTES = 16 * 1024;

/** POST multipart { file }: an image for the paper. Editors only. Returns { id, src }. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded) return NextResponse.json({ error: 'Paper not found' }, { status: 404 });
  if (!loaded.access.canEdit) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const tooLarge = NextResponse.json({ error: `Images must be ${PAPER_ASSET_MAX_BYTES / 1024 / 1024} MB or smaller` }, { status: 413 });
  const limit = PAPER_ASSET_MAX_BYTES + MULTIPART_OVERHEAD_BYTES;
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
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose an image to upload' }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkPaperAsset(bytes);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  let asset;
  try {
    asset = await savePaperAsset({ paperId: id, orgId, content: bytes, contentType: check.contentType, source: 'upload', createdBy: user.id });
  } catch (err) {
    if (err instanceof PaperAssetsFullError) return NextResponse.json({ error: err.message }, { status: 413 });
    throw err;
  }
  await recordAuditEventBestEffort({ orgId, actorEmail: user.email, action: 'paper.asset_upload', target: id, metadata: { assetId: asset.id, contentType: asset.contentType, bytes: asset.bytes } });
  return NextResponse.json({ id: asset.id, src: `/api/papers/${id}/assets/${asset.id}` }, { status: 201 });
}
