import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { dashboards, dashboardWidgets, dashboardBookmarks, messages, sessions } from '@/lib/db/schema';
import { and, eq, desc, ilike, or, sql, SQL } from 'drizzle-orm';
import { Dashboard, DashboardFilterDefinition, DashboardLayoutConfig, Label } from '@/types';
import { createDashboardVersion } from '@/lib/dashboard/version-manager';
import { dashboardIsPublic, orgCanEdit } from '@/lib/access/visibility';
import {
  dashboardHasAllLabels,
  dashboardMatchesLabelName,
  getLabelsForDashboards,
  parseLabelFilter,
} from '@/lib/labels/queries';

function mapDashboard(
  row: typeof dashboards.$inferSelect,
  extra?: { bookmark_count?: number; labels?: Label[] },
): Dashboard {
  return {
    id: row.id,
    user_id: row.userId,
    session_id: row.sessionId,
    title: row.title,
    description: row.description,
    layout_config: row.layoutConfig as DashboardLayoutConfig,
    filter_definitions: (row.filterDefinitions ?? []) as DashboardFilterDefinition[],
    filter_values: row.filterValues as Record<string, unknown>,
    is_public: dashboardIsPublic(row.viewAccess),
    org_can_edit: orgCanEdit(row.editAccess),
    view_access: row.viewAccess,
    edit_access: row.editAccess,
    thumbnail: row.thumbnail,
    active_version_id: row.activeVersionId,
    certified_by: row.certifiedBy,
    certified_at: row.certifiedAt?.toISOString() ?? null,
    created_at: row.createdAt?.toISOString() ?? '',
    updated_at: row.updatedAt?.toISOString() ?? '',
    bookmark_count: extra?.bookmark_count ?? 0,
    labels: extra?.labels ?? [],
  };
}

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const url = new URL(request.url);
  const search = url.searchParams.get('search')?.trim() ?? '';
  const labelIds = parseLabelFilter(url.searchParams.get('labels'));

  const nonEmpty = sql`(
    (SELECT COUNT(*) FROM ${dashboardWidgets} WHERE ${dashboardWidgets.dashboardId} = ${dashboards.id}) > 0
    OR (SELECT COUNT(*) FROM ${messages} WHERE ${messages.sessionId} = ${dashboards.sessionId} AND ${messages.role} = 'user') > 0
  )`;

  const bookmarkCountSql = sql<number>`(
    SELECT COUNT(*)::int FROM ${dashboardBookmarks}
    WHERE ${dashboardBookmarks.dashboardId} = ${dashboards.id}
  )`;

  const conditions: SQL[] = [eq(dashboards.userId, user.id), nonEmpty];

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
      dashboard: dashboards,
      bookmarkCount: bookmarkCountSql,
    })
    .from(dashboards)
    .where(and(eq(dashboards.orgId, orgId), ...conditions))
    .orderBy(sql`${dashboards.certifiedAt} IS NULL ASC`, desc(dashboards.updatedAt));

  const labelsByDashboard = await getLabelsForDashboards(rows.map((r) => r.dashboard.id));

  return NextResponse.json(
    rows.map((r) =>
      mapDashboard(r.dashboard, {
        bookmark_count: r.bookmarkCount,
        labels: labelsByDashboard.get(r.dashboard.id) ?? [],
      }),
    ),
  );
}

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const body = await request.json();
  const { title, description } = body as {
    title: string;
    description?: string;
  };

  if (!title) {
    return NextResponse.json({ error: 'Title is required' }, { status: 400 });
  }

  // Create a backing session for the dashboard chat
  const [session] = await db
    .insert(sessions)
    .values({
      userId: user.id,
      title: `Dashboard: ${title}`,
      orgId,
    })
    .returning({ id: sessions.id });

  // Create the dashboard
  const [dashboard] = await db
    .insert(dashboards)
    .values({
      userId: user.id,
      sessionId: session.id,
      title,
      description: description ?? null,
      orgId,
    })
    .returning();

  // Baseline v1 so there's always a valid "restore to start" target.
  try {
    await createDashboardVersion({
      dashboardId: dashboard.id,
      orgId,
      authorKind: 'baseline',
      authorUserId: user.id,
      changeSummary: 'Initial dashboard',
    });
  } catch (err) {
    console.error('[dashboards:create] Failed to write baseline version:', err);
  }

  const [refreshed] = await db
    .select()
    .from(dashboards)
    .where(and(eq(dashboards.id, dashboard.id), eq(dashboards.orgId, orgId)));

  return NextResponse.json(mapDashboard(refreshed ?? dashboard), { status: 201 });
}
