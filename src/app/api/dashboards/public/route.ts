import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { dashboards, dashboardWidgets, dashboardBookmarks, messages, profiles } from '@/lib/db/schema';
import { and, desc, eq, ilike, or, sql, SQL } from 'drizzle-orm';
import { PublicDashboardSummary } from '@/types';
import {
  dashboardHasAllLabels,
  dashboardMatchesLabelName,
  getLabelsForDashboards,
  parseLabelFilter,
} from '@/lib/labels/queries';
import { dashboardHasThumbnailSql, dashboardThumbnailUrl } from '@/lib/dashboard/thumbnail';
import { promptTerms } from '@/lib/prompt-terms';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const url = new URL(request.url);
  const search = url.searchParams.get('search')?.trim() ?? '';
  // The home page's prompt, matched word by word (any word) and ranked by how
  // many hit, where `search` matches its whole text.
  const terms = promptTerms(url.searchParams.get('prompt') ?? '');
  const limitParam = Number(url.searchParams.get('limit') ?? DEFAULT_LIMIT);
  const offsetParam = Number(url.searchParams.get('offset') ?? 0);
  const limit = Math.min(Math.max(1, Number.isFinite(limitParam) ? limitParam : DEFAULT_LIMIT), MAX_LIMIT);
  const offset = Math.max(0, Number.isFinite(offsetParam) ? offsetParam : 0);

  const widgetCountSql = sql<number>`(
    SELECT COUNT(*)::int FROM ${dashboardWidgets}
    WHERE ${dashboardWidgets.dashboardId} = ${dashboards.id}
  )`;

  const bookmarkCountSql = sql<number>`(
    SELECT COUNT(*)::int FROM ${dashboardBookmarks}
    WHERE ${dashboardBookmarks.dashboardId} = ${dashboards.id}
  )`;

  const isBookmarkedSql = sql<boolean>`(
    SELECT COUNT(*) > 0 FROM ${dashboardBookmarks}
    WHERE ${dashboardBookmarks.dashboardId} = ${dashboards.id}
    AND ${dashboardBookmarks.userId} = ${user.id}
  )`;

  const nonEmpty = sql`(
    (SELECT COUNT(*) FROM ${dashboardWidgets} WHERE ${dashboardWidgets.dashboardId} = ${dashboards.id}) > 0
    OR (SELECT COUNT(*) FROM ${messages} WHERE ${messages.sessionId} = ${dashboards.sessionId} AND ${messages.role} = 'user') > 0
  )`;

  const conditions: SQL[] = [eq(dashboards.viewAccess, 'public'), nonEmpty];
  if (search) {
    const pattern = `%${search}%`;
    // Label names participate in free-text search, so typing a label finds the
    // dashboards carrying it.
    const searchCondition = or(
      ilike(dashboards.title, pattern),
      ilike(dashboards.description, pattern),
      dashboardMatchesLabelName(pattern),
    );
    if (searchCondition) conditions.push(searchCondition);
  }

  // Terms are letters and digits only (promptTerms), so no LIKE wildcards.
  const termMatches = terms.map((term) => {
    const pattern = `%${term}%`;
    return {
      inTitle: ilike(dashboards.title, pattern),
      elsewhere: or(ilike(dashboards.description, pattern), dashboardMatchesLabelName(pattern)) ?? sql`false`,
    };
  });
  const anyTerm = or(...termMatches.flatMap(({ inTitle, elsewhere }) => [inTitle, elsewhere]));
  if (anyTerm) conditions.push(anyTerm);
  // Two points a term in the title, one in the description or a label (as scorePromptTerms).
  const termScore = sql.join(
    termMatches.map(({ inTitle, elsewhere }) => sql`(CASE WHEN ${inTitle} THEN 2 WHEN ${elsewhere} THEN 1 ELSE 0 END)`),
    sql` + `,
  );

  const labelIds = parseLabelFilter(url.searchParams.get('labels'));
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
      isBookmarked: isBookmarkedSql,
      certifiedBy: dashboards.certifiedBy,
      certifiedAt: dashboards.certifiedAt,
      authorId: profiles.id,
      authorEmail: profiles.email,
    })
    .from(dashboards)
    .innerJoin(profiles, eq(profiles.id, dashboards.userId))
    .where(and(eq(dashboards.orgId, orgId), ...conditions))
    .orderBy(
      ...(termMatches.length > 0 ? [sql`${termScore} DESC`] : []),
      sql`${dashboards.certifiedAt} IS NULL ASC`,
      desc(dashboards.updatedAt),
    )
    .limit(limit + 1)
    .offset(offset);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const labelsByDashboard = await getLabelsForDashboards(pageRows.map((r) => r.id));

  const payload: { dashboards: PublicDashboardSummary[]; has_more: boolean } = {
    dashboards: pageRows.map((row) => ({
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
      is_bookmarked: row.isBookmarked ?? false,
      author: { id: row.authorId, email: row.authorEmail },
      labels: labelsByDashboard.get(row.id) ?? [],
    })),
    has_more: hasMore,
  };

  return NextResponse.json(payload);
}
