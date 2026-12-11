import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { workflows } from '@/lib/db/schema';
import { getWorkflowRole } from '@/lib/agent/tools/workflow-app';
import { isValidAppThumbnail } from '@/lib/workflow-app/thumbnail';

/**
 * Serves the Apps-list thumbnail as an image, so the list endpoint doesn't
 * inline up to 250KB of data URL per card. Same visibility as the app itself.
 * The list adds `?v=<updated_at>`; thumbnail saves don't bump updated_at, so
 * the cache is kept short.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const { id } = await params;

  if (!(await getWorkflowRole(id, user.id, orgId))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [row] = await db.select({ thumbnail: workflows.thumbnail }).from(workflows).where(and(eq(workflows.id, id), eq(workflows.orgId, orgId)));
  const match = row?.thumbnail?.match(/^data:(image\/(?:jpeg|png));base64,(.+)$/);
  if (!match) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return new NextResponse(new Uint8Array(Buffer.from(match[2], 'base64')), {
    headers: {
      'Content-Type': match[1],
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/**
 * Stores the Apps-list thumbnail. The image is rendered by the app itself in
 * its sandbox and relayed by the host page (the host can't screenshot a
 * cross-origin iframe), so it's untrusted input: raster data URLs only, size
 * capped like dashboard thumbnails, and only editors can set it.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const { id } = await params;

  const role = await getWorkflowRole(id, user.id, orgId);
  if (!role) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (role !== 'owner' && role !== 'editor') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = (await request.json().catch(() => null)) as { thumbnail?: unknown } | null;
  if (!isValidAppThumbnail(body?.thumbnail)) {
    return NextResponse.json({ error: 'Thumbnail must be a JPEG/PNG data URL under 250KB' }, { status: 400 });
  }
  await db.update(workflows).set({ thumbnail: body.thumbnail }).where(and(eq(workflows.id, id), eq(workflows.orgId, orgId)));
  return NextResponse.json({ success: true });
}
