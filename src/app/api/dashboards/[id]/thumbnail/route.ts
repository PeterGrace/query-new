import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { decideDashboardAccess } from '@/lib/access/org-edit';
import { dashboards } from '@/lib/db/schema';
import { and, eq, isNull } from 'drizzle-orm';
import { isValidAppThumbnail } from '@/lib/workflow-app/thumbnail';

/**
 * Serves a dashboard's card thumbnail as an image, so the lists don't inline
 * up to 250KB of data URL per card (the home page re-reads its list as a
 * prompt is typed). Same visibility as the dashboard. The lists add
 * `?v=<updated_at>`; thumbnail saves don't bump updated_at, so the cache is
 * kept short.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const { id } = await params;

  const [row] = await db
    .select({
      userId: dashboards.userId,
      viewAccess: dashboards.viewAccess,
      editAccess: dashboards.editAccess,
      thumbnail: dashboards.thumbnail,
    })
    .from(dashboards)
    .where(and(eq(dashboards.id, id), eq(dashboards.orgId, orgId)));
  if (!row || !decideDashboardAccess(row, user.id).canView) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const match = row.thumbnail?.match(/^data:(image\/(?:jpeg|png));base64,(.+)$/);
  if (!match) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return new NextResponse(new Uint8Array(Buffer.from(match[2], 'base64')), {
    headers: {
      'Content-Type': match[1],
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id } = await params;

  const [dashboard] = await db
    .select()
    .from(dashboards)
    .where(and(eq(dashboards.id, id), eq(dashboards.orgId, orgId)));

  if (!dashboard) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // canView, not canEdit, may write: useDashboardThumbnail captures
  // client-side for whoever opens the page, viewers included. The card is
  // shown to everyone who can list the dashboard, so the image is untrusted
  // input: a raster data URL only (the hook sends a JPEG), and only an editor
  // may replace or clear a stored card; a viewer may only fill an empty one.
  const access = decideDashboardAccess(dashboard, user.id);
  if (!access.canView) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as { thumbnail?: unknown } | null;
  const value = body?.thumbnail;
  const thumbnail = value === null ? null : isValidAppThumbnail(value) ? value : undefined;

  if (thumbnail === undefined) {
    return NextResponse.json({ error: 'Thumbnail must be a JPEG/PNG data URL under 250KB' }, { status: 400 });
  }
  if (!access.canEdit && (thumbnail === null || dashboard.thumbnail)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // A viewer's write is conditional on the card still being empty: the check
  // above is a separate read, so an editor's image saved in between would
  // otherwise be overwritten.
  const updated = await db
    .update(dashboards)
    .set({ thumbnail })
    .where(
      access.canEdit
        ? and(eq(dashboards.id, id), eq(dashboards.orgId, orgId))
        : and(eq(dashboards.id, id), eq(dashboards.orgId, orgId), isNull(dashboards.thumbnail)),
    )
    .returning({ id: dashboards.id });

  if (!access.canEdit && updated.length === 0) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  return NextResponse.json({ success: true });
}
