import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { dashboards, dashboardBookmarks, dashboardWidgets, profiles } from '@/lib/db/schema';
import { and, desc, eq, ilike, inArray, or, sql, SQL } from 'drizzle-orm';
import { PublicDashboardSummary } from '@/types';
import {
  dashboardHasAllLabels,
  dashboardMatchesLabelName,
  getLabelsForDashboards,
  parseLabelFilter,
} from '@/lib/labels/queries';
import { dashboardHasThumbnailSql, dashboardThumbnailUrl } from '@/lib/dashboard/thumbnail';

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const url = new URL(request.url);
  const search = url.searchParams.get('search')?.trim() ?? '';
  const labelIds = parseLabelFilter(url.searchParams.get('labels'));

  const bookmarkCountSql = sql<number>`(
    SELECT COUNT(*)::int FROM ${dashboardBookmarks} AS db2
    WHERE db2.dashboard_id = ${dashboards.id}
  )`;

  const widgetCountSql = sql<number>`(
    SELECT COUNT(*)::int FROM ${dashboardWidgets}
    WHERE ${dashboardWidgets.dashboardId} = ${dashboards.id}
  )`;

  // A bookmark is kept when the dashboard stops being viewable (made private,
  // org edit turned off); listing it would keep showing its title and data
  // thumbnail. decideDashboardAccess's canView for a user of this org, as SQL.
  const viewable = or(
    eq(dashboards.userId, user.id),
    inArray(dashboards.viewAccess, ['org', 'public']),
    eq(dashboards.editAccess, 'org'),
  );
  const conditions: SQL[] = [eq(dashboardBookmarks.userId, user.id)];
  if (viewable) conditions.push(viewable);

  if (search) {
    const pattern = `%${search}%`;
    const match = or(
      ilike(dashboards.title, pattern),
      ilike(dashboards.description, pattern),
      dashboardMatchesLabelName(pattern),
    );
    if (match) conditions.push(match);
  }

  if (labelIds.length > 0) {
    conditions.push(dashboardHasAllLabels(labelIds));
  }

  const rows = await db
    .select({
      id: dashboards.id,
      title: dashboards.title,
      description: dashboards.description,
      hasThumbnail: dashboardHasThumbnailSql,
      updatedAt: dashboards.updatedAt,
      createdAt: dashboards.createdAt,
      widgetCount: widgetCountSql,
      bookmarkCount: bookmarkCountSql,
      certifiedBy: dashboards.certifiedBy,
      certifiedAt: dashboards.certifiedAt,
      authorId: profiles.id,
      authorEmail: profiles.email,
      bookmarkedAt: dashboardBookmarks.createdAt,
    })
    .from(dashboardBookmarks)
    .innerJoin(dashboards, eq(dashboards.id, dashboardBookmarks.dashboardId))
    .innerJoin(profiles, eq(profiles.id, dashboards.userId))
    .where(and(eq(dashboards.orgId, orgId), ...conditions))
    .orderBy(desc(dashboardBookmarks.createdAt));

  const labelsByDashboard = await getLabelsForDashboards(rows.map((r) => r.id).filter(Boolean));

  const result: PublicDashboardSummary[] = rows
    .filter((r) => r.id !== null)
    .map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      thumbnail: row.hasThumbnail ? dashboardThumbnailUrl(row.id, row.updatedAt) : null,
      updated_at: row.updatedAt?.toISOString() ?? '',
      created_at: row.createdAt?.toISOString() ?? '',
      widget_count: row.widgetCount ?? 0,
      bookmark_count: row.bookmarkCount ?? 0,
      certified_by: row.certifiedBy,
      certified_at: row.certifiedAt?.toISOString() ?? null,
      is_bookmarked: true,
      author: { id: row.authorId, email: row.authorEmail },
      labels: labelsByDashboard.get(row.id) ?? [],
    }));

  return NextResponse.json(result);
}
