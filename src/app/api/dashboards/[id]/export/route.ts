import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { decideDashboardAccess } from '@/lib/access/org-edit';
import { dashboards, dashboardWidgets } from '@/lib/db/schema';
import { and, eq } from 'drizzle-orm';
import { buildManifest, checkPortability, manifestFilename } from '@/lib/dashboards/portable';
import { listPortableConnections } from '@/lib/warehouse/connections';

/**
 * Downloads a dashboard as a portable JSON manifest.
 *
 * `?inspect=1` returns the portability warnings only, so the UI can tell the
 * user what will and will not survive the move before they download anything.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id } = await params;
  const [dashboard] = await db.select().from(dashboards).where(and(eq(dashboards.id, id), eq(dashboards.orgId, orgId)));
  if (!dashboard) {
    return NextResponse.json({ error: 'Dashboard not found' }, { status: 404 });
  }
  // Same visibility rule as viewing: owner, or anyone if it is public.
  if (!decideDashboardAccess(dashboard, user.id).canView) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const [widgets, connections] = await Promise.all([
    db.select().from(dashboardWidgets).where(eq(dashboardWidgets.dashboardId, id)),
    // A config that doesn't validate still exports: each widget's connection as its id alone.
    listPortableConnections(orgId).catch((error) => {
      console.warn('[dashboard-export] connections unreadable:', error instanceof Error ? error.message : error);
      return [];
    }),
  ]);

  const manifest = buildManifest(
    {
      title: dashboard.title,
      description: dashboard.description,
      layoutConfig: dashboard.layoutConfig,
      filterDefinitions: dashboard.filterDefinitions,
      filterValues: dashboard.filterValues,
    },
    widgets.map((w) => ({
      type: w.type,
      title: w.title,
      config: w.config,
      position: w.position,
      query: w.query,
      queryParams: w.queryParams,
      dataSource: w.dataSource,
      connectionId: w.connectionId,
      sortOrder: w.sortOrder,
    })),
    { host: request.nextUrl.host },
    connections,
  );

  const warnings = checkPortability(manifest);

  if (request.nextUrl.searchParams.get('inspect')) {
    return NextResponse.json({
      title: dashboard.title,
      widgetCount: manifest.widgets.length,
      bytes: JSON.stringify(manifest).length,
      warnings,
    });
  }

  return new NextResponse(JSON.stringify(manifest, null, 2), {
    headers: {
      'content-type': 'application/json',
      'content-disposition': `attachment; filename="${manifestFilename(dashboard.title)}"`,
    },
  });
}
